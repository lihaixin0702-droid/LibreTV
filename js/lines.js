function validMirrorUrls(episodes, urls) {
    return Array.isArray(urls) && urls.length === episodes.length && urls.length > 0 &&
        urls.every((url, i) => {
            if (!isHttpUrl(url) || !isHttpUrl(episodes[i])) return false;
            const a = new URL(url);
            const b = new URL(episodes[i]);
            return a.protocol === 'https:' && a.hostname !== b.hostname && a.pathname === b.pathname &&
                a.search === b.search && /\.m3u8$/i.test(a.pathname);
        });
}

// 只接受来自同一片源备用目录、影片 ID 和每集路径都匹配的镜像。
async function getMediaMirror(snapshot) {
    const {mirror, episodes, title} = snapshot;
    const source = API_SITES[mirror?.code];
    if (!source?.mediaMirror || !/^\d+$/.test(mirror.id) || !episodes.length) return;
    const base = mirror.usedMirror ? source.api : source.mirror;
    const {data} = await fetchCatalog({api: base}, API_CONFIG.detail.path + mirror.id,
        API_CONFIG.detail.headers, AbortSignal.timeout(8000), true);
    const item = data.list[0];
    if (item.vod_name !== title || String(item.vod_id) !== String(mirror.id)) return;
    const entries = parsePlaylist(item);
    const urls = entries.map(entry => entry.url);
    if (!validMirrorUrls(episodes, urls) ||
        !entries.every((entry, i) => entry.label === snapshot.labels?.[i])) return;
    return urls;
}

// 用当前浏览器实际解码第一帧，测完立即释放媒体和网络连接。
function measureLine(url, signal) {
    return new Promise(resolve => {
        const video = document.createElement('video');
        const started = performance.now();
        let hls, done = false;
        const finish = result => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', fail);
            video.onloadeddata = video.onerror = null;
            hls?.destroy();
            video.removeAttribute('src');
            video.load();
            resolve(result);
        };
        const fail = () => finish(null);
        const timer = setTimeout(fail, 10000);
        signal.addEventListener('abort', fail, {once: true});
        video.playsInline = true;
        video.muted = true;
        video.preload = 'auto';
        video.onerror = fail;
        video.onloadeddata = () => finish(video.videoWidth ? {
            width: video.videoWidth, height: video.videoHeight, ms: Math.round(performance.now() - started)
        } : null);
        try {
            if (video.canPlayType('application/vnd.apple.mpegurl')) {
                video.src = url;
            } else if (window.Hls?.isSupported()) {
                hls = new Hls({maxBufferLength: 2, maxMaxBufferLength: 4, startLevel: -1});
                hls.on(Hls.Events.ERROR, (_, error) => { if (error.fatal) fail(); });
                hls.loadSource(url);
                hls.attachMedia(video);
            } else return fail();
            video.play().catch(error => { if (error.name !== 'NotAllowedError') fail(); });
        } catch { fail(); }
    });
}

function createLinePicker(snapshot, onSwitch, onRemember) {
    const {episodes, sourceName} = snapshot;
    const source = typeof snapshot.sourceCode === 'string' ? API_SITES[snapshot.sourceCode]
        : Object.values(API_SITES).find(api => api.name === sourceName);
    const mode = siteStorage.getItem('adSourceMode');
    const lines = new Map([['main', {name: sourceName || '原线路', urls: episodes, sampledAds: source?.sampledAds}]]);
    const selected = siteStorage.readJSON('selectedAPIs');
    if (Array.isArray(snapshot.routes)) {
        for (const {code, urls} of snapshot.routes.filter(Boolean)) {
            if (typeof code !== 'string' || !Object.hasOwn(API_SITES, code) || API_SITES[code].adult ||
                skipSampledSource(code, mode) || (Array.isArray(selected) && !selected.includes(code))) continue;
            if (Array.isArray(urls) && urls.length === episodes.length &&
                urls.every(url => url === null || (isHttpUrl(url) && url.startsWith('https://')))) {
                lines.set(code, {name: API_SITES[code].name, urls, sampledAds: API_SITES[code].sampledAds});
            }
        }
    }
    const label = document.getElementById('playingSource');
    const quality = document.getElementById('resolution');
    const panel = document.getElementById('linePanel');
    const list = document.getElementById('lineList');
    const toggle = document.getElementById('lineToggle');
    const test = document.getElementById('measureLines');
    const hint = document.getElementById('lineHint');
    const samples = new Map();
    let index, active = 'main', triedMirror = false, task, started, ranked = false;
    function available() {
        return [...lines].filter(([key, line]) => key === 'main' || line.urls[index]);
    }
    function render() {
        const current = lines.get(active);
        label.textContent = current.name + (current.sampledAds ? ' · ' + current.sampledAds : '');
        const measured = samples.get(active);
        quality.textContent = measured?.width ? measured.width + ' × ' + measured.height : '';
        const choices = available();
        toggle.hidden = choices.length < 2;
        toggle.textContent = '切换线路 (' + choices.length + ')';
        if (panel.hidden) return;
        const buttons = [];
        const measuredLines = ranked ? choices.map(([key]) => samples.get(key)).filter(s => s?.width && s.ms > 0) : [];
        const fastest = Math.min(...measuredLines.map(s => s.ms));
        const pixels = measuredLines.map(s => s.width * s.height);
        const highest = Math.max(...pixels);
        // 同等清晰度按用户当前网络的起播用时选择，不按服务器所在地区推测。
        const preferred = ranked && measuredLines.length > 1 && choices.filter(([key, line]) => {
            const s = samples.get(key);
            return !line.sampledAds && s?.width >= 1280 && s.height >= 720 && s.ms > 0;
        }).sort(([a], [b]) => {
            const x = samples.get(a), y = samples.get(b);
            return y.width * y.height - x.width * x.height || x.ms - y.ms;
        })[0]?.[0];
        for (const [key, line] of choices) {
            const sample = samples.get(key);
            const button = document.createElement('button');
            button.type = 'button';
            button.disabled = key === active;
            button.dataset.line = key;
            const name = document.createElement('strong');
            name.textContent = line.name + (key === active ? ' · 当前' : '');
            const detail = document.createElement('span');
            detail.textContent = sample?.width ? sample.width + ' × ' + sample.height +
                (sample.ms ? ' · ' + (sample.ms / 1000).toFixed(1) + ' 秒' : '') :
                sample === null ? '测速未通过' : task ? '测速中…' : '未测速';
            button.append(name, detail);
            if (line.sampledAds) {
                const warning = document.createElement('small');
                warning.className = 'sample-warning';
                warning.textContent = '抽查有' + line.sampledAds;
                button.append(warning);
            }
            if (measuredLines.length > 1 && sample?.width) {
                const badges = [];
                if (key === preferred) badges.push('高清优选');
                if (sample.ms === fastest && measuredLines.some(s => s.ms > fastest)) badges.push('起播最快');
                if (sample.width * sample.height === highest && pixels.some(n => n < highest)) badges.push('分辨率最高');
                if (badges.length) {
                    const badge = document.createElement('small');
                    badge.textContent = badges.join(' · ');
                    button.append(badge);
                }
            }
            button.onclick = () => {
                stop();
                triedMirror = false;
                hint.textContent = '';
                remember(key);
                setOpen(false);
                toggle.focus();
                onSwitch(line.urls[index]);
            };
            buttons.push(button);
        }
        list.replaceChildren(...buttons);
    }
    function stop() {
        task?.abort();
        task = null;
        test.textContent = '测速';
    }
    function setOpen(open) {
        panel.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        if (!open) stop();
        render();
    }
    function remember(key) {
        active = key;
        started = performance.now();
        const page = new URL(location.href);
        if (key === 'main') page.searchParams.delete('line');
        else page.searchParams.set('line', key);
        history.replaceState(history.state, '', page);
        onRemember();
        render();
    }
    toggle.onclick = () => setOpen(panel.hidden);
    test.onclick = async () => {
        if (task) {
            stop();
            render();
            return;
        }
        const run = task = new AbortController();
        ranked = false;
        const queue = available().map(([key]) => key).filter(key => key !== active);
        test.textContent = '停止测速';
        queue.forEach(key => samples.delete(key));
        render();
        const worker = async () => {
            while (queue.length && !run.signal.aborted) {
                const key = queue.shift();
                const sample = await measureLine(lines.get(key).urls[index], run.signal);
                if (run.signal.aborted) return;
                samples.set(key, sample);
                render();
            }
        };
        await Promise.all([worker(), worker()]);
        if (run.signal.aborted) return;
        stop();
        ranked = true;
        render();
    };
    window.addEventListener('pagehide', stop);
    const mirror = snapshot.mirror;
    if (typeof mirror?.code === 'string' && API_SITES[mirror.code]?.mediaMirror) {
        const name = sourceName + ' · 镜像';
        if (validMirrorUrls(episodes, snapshot.mirrorUrls)) {
            lines.set('mirror', {name, urls: snapshot.mirrorUrls, sampledAds: API_SITES[mirror.code].sampledAds});
        } else getMediaMirror(snapshot).then(urls => {
            if (!urls) return;
            lines.set('mirror', {name, urls, sampledAds: API_SITES[mirror.code].sampledAds});
            playbackState.saveMirror(snapshot, urls);
            render();
        }).catch(() => {}); // 镜像不可用时保留原线路。
    }
    return {
        start(i, url) {
            index = i;
            const key = new URLSearchParams(location.search).get('line');
            active = lines.get(key)?.urls[index] ? key : 'main';
            triedMirror = false;
            ranked = false;
            started = performance.now();
            hint.textContent = key && key !== active && key !== 'mirror' ? '本集无所选线路，已使用原片源' : '';
            samples.clear();
            setOpen(false);
            return lines.get(active).urls[index] || url;
        },
        ready(video) {
            if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
            const ms = samples.get(active)?.ms || Math.round(performance.now() - started);
            samples.set(active, {width: video.videoWidth, height: video.videoHeight, ms});
            render();
        },
        retry() {
            if (triedMirror || !lines.has('mirror') || !['main', 'mirror'].includes(active)) return;
            triedMirror = true;
            remember(active === 'main' ? 'mirror' : 'main');
            hint.textContent = '原线路连接异常，已自动换线';
            return lines.get(active).urls[index];
        }
    };
}
