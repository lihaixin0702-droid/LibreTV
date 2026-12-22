// 主站迟迟不返回或报错时，才向同一目录的备用站发出请求。
async function fetchCatalog(source, path, headers, signal, detail = false) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (signal.aborted) throw signal.reason;
    signal.addEventListener('abort', cancel, {once: true});
    const get = async base => {
        const response = await fetch(PROXY_URL + encodeURIComponent(base + path), {
            headers, signal: controller.signal
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = await response.json();
        // 如意等目录在搜索成功但没有命中时返回 list: null。详情仍需有效条目。
        if (!detail && data?.code === 1 && data.total === 0 && data.list === null) {
            data.list = [];
        }
        if (!Array.isArray(data?.list)) throw new Error('片源数据无效');
        if (detail) {
            const item = data.list[0];
            if (!item || (!item.vod_play_url && !item.vod_content?.match?.(M3U8_PATTERN))) {
                throw new Error('片源详情中没有播放地址');
            }
        }
        return {data, base};
    };
    let timer;
    try {
        const primary = get(source.api);
        if (!source.mirror) return await primary;
        const backup = new Promise((resolve, reject) => {
            let started = false;
            const start = () => {
                if (started || controller.signal.aborted) return;
                started = true;
                resolve(get(source.mirror));
            };
            timer = setTimeout(start, 2500);
            primary.catch(start);
            controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once: true});
        });
        return await Promise.any([primary, backup]);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        cancel();
    }
}

// 闪电只支持分类和按编号取详情。只缓存已成功读取的页面，不在不同搜索间共用进行中的请求。
const lightningPages = new Map();
async function lightningPage(type, page, signal) {
    const source = API_SITES.sdzy;
    if ((type && !Object.hasOwn(source.categories, type)) || !Number.isSafeInteger(page) || page < 1) {
        throw new Error('闪电分类或页码无效');
    }
    const path = '/api.php/provide/vod/?ac=videolist' + (type ? '&t=' + type : '') + '&pg=' + page;
    const cached = lightningPages.get(path);
    if (cached && Date.now() < cached.expires) return cached.data;
    const {data} = await fetchCatalog(source, path, API_CONFIG.search.headers, signal);
    const list = data.list.filter(item => item && Object.hasOwn(source.categories, item.type_id) &&
        (!type || Number(item.type_id) === type) && /^\d+$/.test(item.vod_id) &&
        typeof item.vod_name === 'string' && parsePlaylist(item, source).length);
    const result = {list, pagecount: Number(data.pagecount) || page};
    lightningPages.set(path, {data: result, expires: Date.now() + 300000});
    if (lightningPages.size > 12) lightningPages.delete(lightningPages.keys().next().value);
    return result;
}

async function searchCatalog(source, query, signal) {
    if (source !== API_SITES.sdzy) {
        const {data} = await fetchCatalog(source, API_CONFIG.search.path + encodeURIComponent(query),
            API_CONFIG.search.headers, signal);
        return data;
    }
    const pages = await Promise.allSettled([
        lightningPage(0, 1, signal), lightningPage(13, 1, signal), lightningPage(13, 2, signal)
    ]);
    const loaded = pages.filter(page => page.status === 'fulfilled');
    if (!loaded.length) throw pages[0].reason;
    const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    const term = normalize(query);
    const matches = new Map();
    for (const page of loaded) {
        for (const item of page.value.list) {
            if (term && normalize(item.vod_name).includes(term)) matches.set(String(item.vod_id), item);
        }
    }
    return {list: [...matches.values()], partial: loaded.length !== pages.length};
}

// Chrome 原生 HLS 无法稳定解码闪电分片。换线、测速和历史续播都按当前地址选择引擎。
function useNativeHls(video, url) {
    if (!video.canPlayType('application/vnd.apple.mpegurl')) return false;
    return !(API_SITES.sdzy.mediaHost.test(new URL(url).host) && window.Hls?.isSupported());
}

// 集号必须来自片源，不能把列表中的第一个条目默认当成第一集。
function parsePlaylist(item, source) {
    const names = String(item.vod_play_from || '').split('$$$');
    const groups = String(item.vod_play_url || '').split('$$$').map((raw, i) => {
        const entries = raw.split('#').map(part => {
            const split = part.indexOf('$');
            return {label: split < 0 ? '' : part.slice(0, split).trim(), url: part.slice(split + 1).trim()};
        }).filter(entry => isHttpUrl(entry.url));
        const streams = entries.filter(entry => /\.m3u8(?:[?#]|$)/i.test(entry.url));
        return {entries, streams, tagged: /m3u8/i.test(names[i])};
    });
    // 补充源混有多组线路，仅展示实测通过的域名，保持原集号。
    if (source?.mediaHost) {
        return groups.map(group => group.streams.filter(entry => {
            const url = new URL(entry.url);
            const allowed = typeof source.mediaHost === 'string'
                ? url.host === source.mediaHost : source.mediaHost.test(url.host);
            return url.protocol === 'https:' && allowed;
        })).find(entries => entries.length) || [];
    }
    const hls = groups.find(group => group.tagged && group.streams.length) || groups.find(group => group.streams.length);
    return hls ? hls.streams : groups[0].entries;
}

function episodeNumber(label) {
    const match = typeof label === 'string' && label.match(/^(?:第\s*)?0*([1-9]\d{0,4})\s*(?:集|话|期)?$/);
    return match ? Number(match[1]) : null;
}

function adjacentEpisode(labels, index) {
    const current = episodeNumber(labels[index]);
    const next = episodeNumber(labels[index + 1]);
    return !current || !next || next === current + 1;
}

function catalogYear(value) {
    return String(value || '').match(/^(?:19|20)\d{2}/)?.[0] || '';
}

// 同片名的不同剪辑、重拍版和番外不宜按位置切换。
function sameEdition(info, item) {
    const year = catalogYear(info.year);
    if (!year || year !== catalogYear(item.vod_year) || item.vod_name !== info.title) return false;
    const names = text => String(text || '').split(/[,，、/]/).map(n => n.trim()).filter(n => n && n !== '未知');
    const overlap = (a, b) => {
        const people = new Set(names(b));
        return new Set(names(a).filter(person => people.has(person))).size;
    };
    return overlap(info.director, item.vod_director) > 0 || overlap(info.actor, item.vod_actor) >= 2;
}

function alignEpisodes(labels, entries, partial = false) {
    // 电影常以「正片」或「HD」作为唯一标签，不把预告等额外条目当正片。
    const feature = /^(?:正片|HD|高清|蓝光|1080P|超清|HD中字|HD国语)$/i;
    if (labels.length === 1 && entries.length === 1 && feature.test(labels[0]) &&
        feature.test(entries[0].label) && /^https:\/\/.+\.m3u8(?:[?#]|$)/i.test(entries[0].url)) {
        return [entries[0].url];
    }
    const numbers = labels.map(episodeNumber);
    const byNumber = new Map(entries.map(entry => [episodeNumber(entry.label), entry.url]));
    if ((!partial && numbers.length !== entries.length) || numbers.includes(null) || byNumber.has(null) ||
        byNumber.size !== entries.length || new Set(numbers).size !== numbers.length) return null;
    const urls = numbers.map(n => byNumber.get(n) || null);
    return urls.every(url => (partial && url === null) || /^https:\/\/.+\.m3u8(?:[?#]|$)/i.test(url)) ? urls : null;
}
