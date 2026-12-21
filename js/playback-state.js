// 剧集快照与历史分开保存，更新进度时不用重新写入整部剧的地址。
const playbackState = (() => {
    const tabKey = 'libretv:activePlaylist';
    const playlistKey = id => 'libretv:playlist:' + id;
    const isId = id => typeof id === 'string' && /^[a-z0-9-]{8,64}$/i.test(id);

    function readHistory() {
        const items = siteStorage.readJSON('viewingHistory');
        if (!Array.isArray(items)) return [];
        return items.filter(item => typeof item?.title === 'string' && item.title.trim() &&
            typeof item.url === 'string' && (isHttpUrl(item.url) || /^\/?player(?:\.html)?\?/.test(item.url))
        ).map(item => ({
            ...item,
            sourceName: typeof item.sourceName === 'string' ? item.sourceName : '',
            episodeIndex: Number.isSafeInteger(item.episodeIndex) && item.episodeIndex >= 0 ? item.episodeIndex : 0,
            playbackPosition: Number.isFinite(item.playbackPosition) ? item.playbackPosition : 0,
            duration: Number.isFinite(item.duration) ? item.duration : 0,
            timestamp: Number.isFinite(item.timestamp) ? item.timestamp : 0
        }));
    }

    function writeHistory(items, previous) {
        const kept = items?.slice(0, 50) ?? [];
        const saved = items === null
            ? siteStorage.removeItem('viewingHistory')
            : siteStorage.setItem('viewingHistory', JSON.stringify(kept));
        if (saved) {
            // 只清理被替换、删除或挤出历史的快照。不影响已打开的标签页。
            const ids = new Set(kept.map(item => item.listId));
            for (const item of previous) {
                if (isId(item.listId) && !ids.has(item.listId)) siteStorage.removeItem(playlistKey(item.listId));
            }
        }
        return saved;
    }

    function open({title, sourceName, sourceCode, seriesKey, episodes, index, reversed, labels, routes, mirror}) {
        const id = crypto.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
        const params = new URLSearchParams({url: episodes[index], title, index, source: sourceName, list: id});
        if (reversed) params.set('reverse', '1');
        const url = 'player.html?' + params;
        const snapshot = JSON.stringify({id, title, sourceName, sourceCode, episodes, labels, routes, mirror});
        const history = readHistory();
        const other = history.filter(item => item.seriesKey
            ? item.seriesKey !== seriesKey
            : item.title !== title || item.sourceName !== sourceName);
        const entry = {title, sourceName, seriesKey, url, listId: id, episodeIndex: index,
            episodeNumber: episodeNumber(labels?.[index]), timestamp: Date.now()};
        if (writeHistory([entry, ...other], history)) siteStorage.setItem(playlistKey(id), snapshot);

        // window.open 会复制 opener 的 sessionStorage，持久存储写满时也能交接剧集。
        try { sessionStorage.setItem(tabKey, snapshot); } catch {}
        try {
            window.open(url, '_blank');
        } finally {
            try { sessionStorage.removeItem(tabKey); } catch {}
        }
    }

    function restore({id, title, sourceName, index, url}) {
        // 校验整份快照，不能过滤后重排集数，否则可能将下一集指向错误地址。
        const matches = list => Array.isArray(list) && list[index] === url && list.every(isHttpUrl);
        if (id === null) {
            // 旧地址只有在片名和当前集地址都吻合时才能沿用旧版共享列表。
            const legacy = siteStorage.readJSON('currentEpisodes');
            return {episodes: title === siteStorage.getItem('currentVideoTitle') && matches(legacy) ? legacy : []};
        }
        if (!isId(id)) return {episodes: []};
        const valid = data => data?.id === id && data.title === title &&
            data.sourceName === sourceName && matches(data.episodes);
        try {
            const tab = JSON.parse(sessionStorage.getItem(tabKey));
            if (valid(tab)) return tab;
        } catch {}
        const saved = siteStorage.readJSON(playlistKey(id));
        if (!valid(saved)) return {episodes: []};
        try { sessionStorage.setItem(tabKey, JSON.stringify(saved)); } catch {}
        return saved;
    }

    // 刷新与历史续播时可立即使用已核对的镜像。异步返回时不复活已清除的历史。
    function saveMirror(snapshot, urls) {
        if (!isId(snapshot.id)) return;
        const text = JSON.stringify({...snapshot, mirrorUrls: urls});
        try {
            if (JSON.parse(sessionStorage.getItem(tabKey))?.id === snapshot.id) {
                sessionStorage.setItem(tabKey, text);
            }
        } catch {}
        const key = playlistKey(snapshot.id);
        if (siteStorage.readJSON(key)?.id === snapshot.id) siteStorage.setItem(key, text);
    }

    function update({id, title, sourceName, index, url, number}, action, position = 0, duration = 0) {
        const history = readHistory();
        const old = history.find(item => id
            ? item.listId === id && item.title === title && item.sourceName === sourceName
            : !item.listId && item.title === title && item.sourceName === sourceName);
        // 后台标签页不得重建已删除或已被新会话替换的记录。
        if (!old && (id || action !== 'start')) return;
        const item = old ? {...old} : {title, sourceName};
        const sameEpisode = old?.episodeIndex === index;
        if (action === 'progress') {
            if (!sameEpisode || (Math.abs(item.playbackPosition - position) < 1 && item.duration === duration)) return;
            item.playbackPosition = position;
            item.duration = duration;
        } else {
            if (action === 'order' && !sameEpisode) return;
            item.url = url;
            item.episodeIndex = index;
            item.episodeNumber = number;
            if (!sameEpisode) {
                item.playbackPosition = 0;
                item.duration = 0;
            }
        }
        item.timestamp = Date.now();
        writeHistory([item, ...history.filter(row => row !== old)], history);
    }

    return { open, restore, saveMirror, update, readHistory, writeHistory };
})();
