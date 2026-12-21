// 存储不可用时仅在当前页面保留修改，其他键仍从浏览器读取。
const siteStorage = (() => {
    const temporary = new Map();
    const unreadable = new Set();
    let warned = false;

    function warn() {
        if (warned) return;
        warned = true;
        if (typeof showToast === 'function') {
            showToast('浏览器存储不可用，部分设置和记录仅在当前页面有效', 'warning');
        }
    }

    function getItem(key) {
        if (temporary.has(key)) return temporary.get(key);
        try {
            return localStorage.getItem(key);
        } catch {
            warn();
            unreadable.add(key);
            temporary.set(key, null);
            return null;
        }
    }

    function setItem(key, value) {
        const text = value === null ? null : String(value);
        // 读取失败时不能假设原值为空，更不能把默认值写回覆盖原值。
        if (unreadable.has(key)) {
            temporary.set(key, text);
            return false;
        }
        try {
            if (text === null) localStorage.removeItem(key);
            else localStorage.setItem(key, text);
            temporary.delete(key);
            return true;
        } catch {
            warn();
            temporary.set(key, text);
            return false;
        }
    }

    function readJSON(key) {
        const raw = getItem(key);
        if (raw === null) return null;
        try {
            return JSON.parse(raw);
        } catch {
            return null;
        }
    }

    function readBoolean(key, defaultValue) {
        const value = getItem(key);
        if (value === 'true' || value === 'false') return value === 'true';
        setItem(key, defaultValue);
        return defaultValue;
    }

    return {
        getItem, setItem, readJSON, readBoolean, removeItem: key => setItem(key, null),
        get temporary() { return warned; }
    };
})();

function isHttpUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\/\S+$/i.test(value)) return false;
    try {
        return Boolean(new URL(value).hostname);
    } catch {
        return false;
    }
}
