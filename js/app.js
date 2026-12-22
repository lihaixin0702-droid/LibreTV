// 全局变量
let selectedAPIs = [];
let customAPIs = [];

// 默认源列表版本与上一版默认源（用于老用户迁移时识别新增和已下线的源）
const DEFAULT_SOURCES_VERSION = '3';
const V1_DEFAULT_SOURCE_IDS = [
    'heimuer', 'ffzy', 'tyyszy', 'zy360', 'wolong', 'cjhw', 'hwba',
    'jisu', 'dbzy', 'bfzy', 'mozhua', 'mdzy', 'ruyi'
];
const V2_DEFAULT_SOURCE_IDS = ['mdzy', 'ruyi', 'hongniu', 'jinying'];

// 添加当前播放的集数索引
let currentEpisodeIndex = 0;
// 添加当前视频的所有集数
let currentEpisodes = [];
// 添加当前视频的标题
let currentVideoTitle = '';
let currentSourceName = '';
let currentSeriesKey = '';
let episodeLabels = [];
let currentDetail = null;
let searchEditions = [];
// 全局变量用于倒序状态
let episodesReversed = false;
let activeSearch = null;

function cancelSearch() {
    searchEditions = [];
    if (!activeSearch) return;
    activeSearch.controllers.forEach(controller => controller.abort());
    activeSearch = null;
    document.getElementById('results').setAttribute('aria-busy', 'false');
}

// 页面初始化
document.addEventListener('DOMContentLoaded', function() {
    migrateDefaultSources();

    siteStorage.readBoolean('yellowFilterEnabled', true);
    siteStorage.readBoolean(PLAYER_CONFIG.adFilteringStorage, true);
    const adMode = document.getElementById('adSourceMode');
    if (adMode) {
        const saved = siteStorage.getItem('adSourceMode');
        adMode.value = ['breaks','strict'].includes(saved) ? saved : 'all';
        adMode.addEventListener('change', () => {
            siteStorage.setItem('adSourceMode', adMode.value);
            updateSelectedApiCount();
        });
    }

    // 初始化API复选框
    initAPICheckboxes();
    
    // 初始化自定义API列表
    renderCustomAPIsList();
    
    // 初始化显示选中的API数量
    updateSelectedApiCount();
    
    // 渲染搜索历史
    renderSearchHistory();
    
    // 设置黄色内容过滤开关初始状态
    const yellowFilterToggle = document.getElementById('yellowFilterToggle');
    if (yellowFilterToggle) {
        yellowFilterToggle.checked = siteStorage.getItem('yellowFilterEnabled') === 'true';
    }
    
    // 设置广告过滤开关初始状态
    const adFilterToggle = document.getElementById('adFilterToggle');
    if (adFilterToggle) {
        adFilterToggle.checked = siteStorage.getItem(PLAYER_CONFIG.adFilteringStorage) !== 'false'; // 默认为true
    }
    
    // 设置事件监听器
    setupEventListeners();
    
    // 初始检查成人API选中状态
    setTimeout(checkAdultAPIsSelected, 100);
});

// 默认源列表升级迁移：保留仍有效的已选内置源、自定义源和过滤偏好，补充新增源并清理已下线源
function migrateDefaultSources() {
    const version = siteStorage.getItem('defaultSourcesVersion');
    const savedCustom = siteStorage.readJSON('customAPIs');
    const savedSelection = siteStorage.readJSON('selectedAPIs');
    const normalAPIs = Object.keys(API_SITES).filter(apiKey => !API_SITES[apiKey].adult && !API_SITES[apiKey].optional);

    // 自定义源的编号是数组下标。丢弃坏条目时，选择记录也要跟着原条目移动。
    const remapped = new Map();
    customAPIs = [];
    if (Array.isArray(savedCustom)) {
        savedCustom.forEach((api, oldIndex) => {
            if (typeof api?.name !== 'string' || !api.name.trim() || !isHttpUrl(api.url)) return;
            remapped.set('custom_' + oldIndex, 'custom_' + customAPIs.length);
            if (api.isAdult !== undefined && typeof api.isAdult !== 'boolean') {
                api.isAdult = api.isAdult === 'true';
            }
            customAPIs.push(api);
        });
    }

    const valid = Array.isArray(savedSelection) ? savedSelection.flatMap(id => {
        if (typeof id !== 'string') return [];
        if (Object.hasOwn(API_SITES, id)) return [id];
        return remapped.has(id) ? [remapped.get(id)] : [];
    }) : [];
    const custom = valid.filter(id => id.startsWith('custom_'));
    let next = valid;
    if (!Array.isArray(savedSelection) || version === null) {
        next = [...normalAPIs, ...custom];
    } else if (version === '1' || version === '2') {
        const previous = version === '1' ? V1_DEFAULT_SOURCE_IDS : V2_DEFAULT_SOURCE_IDS;
        next = [...valid.filter(id => !id.startsWith('custom_')),
            ...normalAPIs.filter(id => !previous.includes(id)), ...custom];
    } else if (savedSelection.length > 0 && !valid.length) {
        // 空数组代表用户主动全不选，损坏的非空列表才恢复默认源。
        next = normalAPIs;
    }

    selectedAPIs = [...new Set(next)];
    const customJSON = JSON.stringify(customAPIs);
    const selectionJSON = JSON.stringify(selectedAPIs);
    if (siteStorage.getItem('customAPIs') !== null && siteStorage.getItem('customAPIs') !== customJSON) {
        siteStorage.setItem('customAPIs', customJSON);
    }
    if (siteStorage.getItem('selectedAPIs') !== selectionJSON) {
        siteStorage.setItem('selectedAPIs', selectionJSON);
    }
    if (version !== DEFAULT_SOURCES_VERSION) siteStorage.setItem('defaultSourcesVersion', DEFAULT_SOURCES_VERSION);
}

// 初始化API复选框
function initAPICheckboxes() {
    const container = document.getElementById('apiCheckboxes');
    container.innerHTML = '';

    // 添加普通API组标题
    const normalTitle = document.createElement('div');
    normalTitle.className = 'api-group-title';
    normalTitle.textContent = '普通资源';
    container.appendChild(normalTitle);
    
    // 创建普通API源的复选框
    Object.keys(API_SITES).forEach(apiKey => {
        const api = API_SITES[apiKey];
        if (api.adult) return; // 跳过成人内容API，稍后添加
        
        const checked = selectedAPIs.includes(apiKey);
        
        const checkbox = document.createElement('div');
        checkbox.className = 'flex items-center';
        checkbox.innerHTML = `
            <input type="checkbox" id="api_${apiKey}" 
                   class="form-checkbox h-3 w-3 text-blue-600 bg-[#222] border border-[#333]" 
                   ${checked ? 'checked' : ''} 
                   data-api="${apiKey}">
            <label for="api_${apiKey}" class="ml-1 text-xs text-gray-400 truncate">${api.name}${api.optional ? ' · 补充' : ''}</label>
        `;
        container.appendChild(checkbox);
        
        // 添加事件监听器
        checkbox.querySelector('input').addEventListener('change', function() {
            updateSelectedAPIs();
            checkAdultAPIsSelected();
        });
    });
    
    // 仅在隐藏设置为false时添加成人API组
    if (!HIDE_BUILTIN_ADULT_APIS) {
        // 添加成人API组标题
        const adultTitle = document.createElement('div');
        adultTitle.className = 'api-group-title adult';
        adultTitle.innerHTML = `黄色资源采集站 <span class="adult-warning">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
        </span>`;
        container.appendChild(adultTitle);
        
        // 创建成人API源的复选框
        Object.keys(API_SITES).forEach(apiKey => {
            const api = API_SITES[apiKey];
            if (!api.adult) return; // 仅添加成人内容API
            
            const checked = selectedAPIs.includes(apiKey);
            
            const checkbox = document.createElement('div');
            checkbox.className = 'flex items-center';
            checkbox.innerHTML = `
                <input type="checkbox" id="api_${apiKey}" 
                       class="form-checkbox h-3 w-3 text-blue-600 bg-[#222] border border-[#333] api-adult" 
                       ${checked ? 'checked' : ''} 
                       data-api="${apiKey}">
                <label for="api_${apiKey}" class="ml-1 text-xs text-pink-400 truncate">${api.name}</label>
            `;
            container.appendChild(checkbox);
            
            // 添加事件监听器
            checkbox.querySelector('input').addEventListener('change', function() {
                updateSelectedAPIs();
                checkAdultAPIsSelected();
            });
        });
    }
    
    // 初始检查成人内容状态
    checkAdultAPIsSelected();
}

// 检查是否有成人API被选中
function checkAdultAPIsSelected() {
    // 查找所有内置成人API复选框
    const adultBuiltinCheckboxes = document.querySelectorAll('#apiCheckboxes .api-adult:checked');
    
    // 查找所有自定义成人API复选框
    const customApiCheckboxes = document.querySelectorAll('#customApisList .api-adult:checked');
    
    const hasAdultSelected = adultBuiltinCheckboxes.length > 0 || customApiCheckboxes.length > 0;
    
    const yellowFilterToggle = document.getElementById('yellowFilterToggle');
    const yellowFilterContainer = yellowFilterToggle.closest('div').parentNode;
    const filterDescription = yellowFilterContainer.querySelector('p.filter-description');
    
    // 如果选择了成人API，禁用黄色内容过滤器
    if (hasAdultSelected) {
        yellowFilterToggle.checked = false;
        yellowFilterToggle.disabled = true;
        siteStorage.setItem('yellowFilterEnabled', 'false');
        
        // 添加禁用样式
        yellowFilterContainer.classList.add('filter-disabled');
        
        // 修改描述文字
        if (filterDescription) {
            filterDescription.innerHTML = '<strong class="text-pink-300">选中黄色资源站时无法启用此过滤</strong>';
        }
        
        // 移除提示信息（如果存在）
        const existingTooltip = yellowFilterContainer.querySelector('.filter-tooltip');
        if (existingTooltip) {
            existingTooltip.remove();
        }
    } else {
        // 启用黄色内容过滤器
        yellowFilterToggle.disabled = false;
        yellowFilterContainer.classList.remove('filter-disabled');
        
        // 恢复原来的描述文字
        if (filterDescription) {
            filterDescription.innerHTML = '过滤"伦理片"等黄色内容';
        }
        
        // 移除提示信息
        const existingTooltip = yellowFilterContainer.querySelector('.filter-tooltip');
        if (existingTooltip) {
            existingTooltip.remove();
        }
    }
}

// 渲染自定义API列表
function renderCustomAPIsList() {
    const container = document.getElementById('customApisList');
    if (!container) return;
    
    if (customAPIs.length === 0) {
        container.innerHTML = '<p class="text-xs text-gray-500 text-center my-2">未添加自定义API</p>';
        return;
    }
    
    container.innerHTML = '';
    customAPIs.forEach((api, index) => {
        const apiItem = document.createElement('div');
        apiItem.className = 'flex items-center justify-between p-1 mb-1 bg-[#222] rounded';
        
        // 根据是否是成人内容设置不同的样式
        const textColorClass = api.isAdult ? 'text-pink-400' : 'text-white';
        
        // 将(18+)标记移到最前面
        const adultTag = api.isAdult ? '<span class="text-xs text-pink-400 mr-1">(18+)</span>' : '';
        
        apiItem.innerHTML = `
            <div class="flex items-center flex-1 min-w-0">
                <input type="checkbox" id="custom_api_${index}" 
                       class="form-checkbox h-3 w-3 text-blue-600 mr-1 ${api.isAdult ? 'api-adult' : ''}" 
                       ${selectedAPIs.includes('custom_' + index) ? 'checked' : ''} 
                       data-custom-index="${index}">
                <div class="flex-1 min-w-0">
                    <div class="text-xs font-medium ${textColorClass} truncate">
                        ${adultTag}${escapeHtml(api.name)}
                    </div>
                    <div class="text-xs text-gray-500 truncate">${escapeHtml(api.url)}</div>
                </div>
            </div>
            <div class="flex items-center">
                <button class="text-blue-500 hover:text-blue-700 text-xs px-1" onclick="editCustomApi(${index})">✎</button>
                <button class="text-red-500 hover:text-red-700 text-xs px-1" onclick="removeCustomApi(${index})">✕</button>
            </div>
        `;
        container.appendChild(apiItem);
        
        // 添加事件监听器
        apiItem.querySelector('input').addEventListener('change', function() {
            updateSelectedAPIs();
            checkAdultAPIsSelected();
        });
    });
}

// 编辑自定义API
function editCustomApi(index) {
    if (index < 0 || index >= customAPIs.length) return;
    
    const api = customAPIs[index];
    
    // 填充表单数据
    const nameInput = document.getElementById('customApiName');
    const urlInput = document.getElementById('customApiUrl');
    const isAdultInput = document.getElementById('customApiIsAdult');
    
    nameInput.value = api.name;
    urlInput.value = api.url;
    if (isAdultInput) isAdultInput.checked = api.isAdult || false;
    
    // 显示表单
    const form = document.getElementById('addCustomApiForm');
    if (form) {
        form.classList.remove('hidden');
        
        // 替换表单按钮操作
        const buttonContainer = form.querySelector('div:last-child');
        buttonContainer.innerHTML = `
            <button onclick="updateCustomApi(${index})" class="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded text-xs">更新</button>
            <button onclick="cancelEditCustomApi()" class="bg-[#444] hover:bg-[#555] text-white px-3 py-1 rounded text-xs">取消</button>
        `;
    }
}

// 更新自定义API
function updateCustomApi(index) {
    if (index < 0 || index >= customAPIs.length) return;
    
    const nameInput = document.getElementById('customApiName');
    const urlInput = document.getElementById('customApiUrl');
    const isAdultInput = document.getElementById('customApiIsAdult');
    
    const name = nameInput.value.trim();
    let url = urlInput.value.trim();
    const isAdult = isAdultInput ? isAdultInput.checked : false;
    
    if (!name || !url) {
        showToast('请输入API名称和链接', 'warning');
        return;
    }
    
    // 确保URL格式正确
    if (!isHttpUrl(url)) {
        showToast('API链接格式不正确，需以http://或https://开头', 'warning');
        return;
    }
    
    // 移除URL末尾的斜杠
    if (url.endsWith('/')) {
        url = url.slice(0, -1);
    }
    
    // 更新API信息
    customAPIs[index] = { name, url, isAdult };
    siteStorage.setItem('customAPIs', JSON.stringify(customAPIs));
    
    // 重新渲染自定义API列表
    renderCustomAPIsList();
    
    // 重新检查成人API选中状态
    checkAdultAPIsSelected();
    
    // 恢复添加按钮
    restoreAddCustomApiButtons();
    
    // 清空表单并隐藏
    nameInput.value = '';
    urlInput.value = '';
    if (isAdultInput) isAdultInput.checked = false;
    document.getElementById('addCustomApiForm').classList.add('hidden');
    
    showToast('已更新自定义API: ' + name, 'success');
}

// 取消编辑自定义API
function cancelEditCustomApi() {
    // 清空表单
    document.getElementById('customApiName').value = '';
    document.getElementById('customApiUrl').value = '';
    const isAdultInput = document.getElementById('customApiIsAdult');
    if (isAdultInput) isAdultInput.checked = false;
    
    // 隐藏表单
    document.getElementById('addCustomApiForm').classList.add('hidden');
    
    // 恢复添加按钮
    restoreAddCustomApiButtons();
}

// 恢复自定义API添加按钮
function restoreAddCustomApiButtons() {
    const form = document.getElementById('addCustomApiForm');
    const buttonContainer = form.querySelector('div:last-child');
    buttonContainer.innerHTML = `
        <button onclick="addCustomApi()" class="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded text-xs">添加</button>
        <button onclick="cancelAddCustomApi()" class="bg-[#444] hover:bg-[#555] text-white px-3 py-1 rounded text-xs">取消</button>
    `;
}

// 更新选中的API列表
function updateSelectedAPIs() {
    // 获取所有内置API复选框
    const builtInApiCheckboxes = document.querySelectorAll('#apiCheckboxes input:checked');
    
    // 获取选中的内置API
    const builtInApis = Array.from(builtInApiCheckboxes).map(input => input.dataset.api);
    
    // 获取选中的自定义API
    const customApiCheckboxes = document.querySelectorAll('#customApisList input:checked');
    const customApiIndices = Array.from(customApiCheckboxes).map(input => 'custom_' + input.dataset.customIndex);
    
    // 合并内置和自定义API
    selectedAPIs = [...builtInApis, ...customApiIndices];
    
    // 保存到localStorage
    siteStorage.setItem('selectedAPIs', JSON.stringify(selectedAPIs));
    
    // 更新显示选中的API数量
    updateSelectedApiCount();
}

// 筛选只影响本次搜索和可选线路，不覆盖用户勾选和自定义源。
function searchSources() {
    const mode = siteStorage.getItem('adSourceMode');
    return selectedAPIs.filter(id => !skipSampledSource(id, mode));
}

// 更新选中的API数量显示
function updateSelectedApiCount() {
    const tools = document.getElementById('lightningTools');
    if (tools) {
        const enabled = searchSources().includes('sdzy');
        tools.hidden = !enabled;
        const note = document.getElementById('lightningNote');
        note.hidden = !selectedAPIs.includes('sdzy');
        note.textContent = enabled
            ? '闪电有博彩插播。关闭设置后，可在搜索框下方按分类浏览。'
            : '当前广告筛选已排除闪电资源。';
        if (!enabled && !document.getElementById('lightningPager').hidden) resetSearchArea();
    }
    const countEl = document.getElementById('selectedApiCount');
    if (countEl) {
        countEl.textContent = selectedAPIs.length;
    }
    const summary = document.getElementById('searchSourceCount');
    if (summary) {
        summary.hidden = document.getElementById('adSourceMode').value === 'all';
        const sources = searchSources();
        const name = sources.length === 1 && API_SITES[sources[0]]?.name;
        summary.textContent = name ? '下次仅搜索' + name : sources.length
            ? '下次搜索使用 ' + sources.length + ' 个源' : '没有可搜索的源，请勾选其他来源或调整筛选';
    }
}

// 全选或取消全选API
function selectAllAPIs(selectAll = true, excludeAdult = false) {
    const checkboxes = document.querySelectorAll('#apiCheckboxes input[type="checkbox"]');
    
    checkboxes.forEach(checkbox => {
        if (excludeAdult && checkbox.classList.contains('api-adult')) {
            checkbox.checked = false;
        } else {
            checkbox.checked = selectAll;
        }
    });
    
    updateSelectedAPIs();
    checkAdultAPIsSelected();
}

// 显示添加自定义API表单
function showAddCustomApiForm() {
    const form = document.getElementById('addCustomApiForm');
    if (form) {
        form.classList.remove('hidden');
    }
}

// 取消添加自定义API - 修改函数来重用恢复按钮逻辑
function cancelAddCustomApi() {
    const form = document.getElementById('addCustomApiForm');
    if (form) {
        form.classList.add('hidden');
        document.getElementById('customApiName').value = '';
        document.getElementById('customApiUrl').value = '';
        const isAdultInput = document.getElementById('customApiIsAdult');
        if (isAdultInput) isAdultInput.checked = false;
        
        // 确保按钮是添加按钮
        restoreAddCustomApiButtons();
    }
}

// 添加自定义API
function addCustomApi() {
    const nameInput = document.getElementById('customApiName');
    const urlInput = document.getElementById('customApiUrl');
    const isAdultInput = document.getElementById('customApiIsAdult');
    
    const name = nameInput.value.trim();
    let url = urlInput.value.trim();
    const isAdult = isAdultInput ? isAdultInput.checked : false;
    
    if (!name || !url) {
        showToast('请输入API名称和链接', 'warning');
        return;
    }
    
    // 确保URL格式正确
    if (!isHttpUrl(url)) {
        showToast('API链接格式不正确，需以http://或https://开头', 'warning');
        return;
    }
    
    // 移除URL末尾的斜杠
    if (url.endsWith('/')) {
        url = url.slice(0, -1);
    }
    
    // 添加到自定义API列表 - 增加isAdult属性
    customAPIs.push({ name, url, isAdult });
    siteStorage.setItem('customAPIs', JSON.stringify(customAPIs));
    
    // 默认选中新添加的API
    const newApiIndex = customAPIs.length - 1;
    selectedAPIs.push('custom_' + newApiIndex);
    siteStorage.setItem('selectedAPIs', JSON.stringify(selectedAPIs));
    
    // 重新渲染自定义API列表
    renderCustomAPIsList();
    
    // 更新选中的API数量
    updateSelectedApiCount();
    
    // 重新检查成人API选中状态
    checkAdultAPIsSelected();
    
    // 清空表单并隐藏
    nameInput.value = '';
    urlInput.value = '';
    if (isAdultInput) isAdultInput.checked = false;
    document.getElementById('addCustomApiForm').classList.add('hidden');
    
    showToast('已添加自定义API: ' + name, 'success');
}

// 移除自定义API
function removeCustomApi(index) {
    if (index < 0 || index >= customAPIs.length) return;
    
    const apiName = customAPIs[index].name;
    
    // 从列表中移除API
    customAPIs.splice(index, 1);
    siteStorage.setItem('customAPIs', JSON.stringify(customAPIs));
    
    // 从选中列表中移除此API
    const customApiId = 'custom_' + index;
    selectedAPIs = selectedAPIs.filter(id => id !== customApiId);
    
    // 更新大于此索引的自定义API索引
    selectedAPIs = selectedAPIs.map(id => {
        if (id.startsWith('custom_')) {
            const currentIndex = parseInt(id.replace('custom_', ''));
            if (currentIndex > index) {
                return 'custom_' + (currentIndex - 1);
            }
        }
        return id;
    });
    
    siteStorage.setItem('selectedAPIs', JSON.stringify(selectedAPIs));
    
    // 重新渲染自定义API列表
    renderCustomAPIsList();
    
    // 更新选中的API数量
    updateSelectedApiCount();
    
    // 重新检查成人API选中状态
    checkAdultAPIsSelected();
    
    showToast('已移除自定义API: ' + apiName, 'info');
}

// 设置事件监听器
function setupEventListeners() {
    const category = document.getElementById('lightningCategory');
    if (category) {
        for (const [id, name] of Object.entries(API_SITES.sdzy.categories)) category.add(new Option(name, id));
        category.value = '13';
    }
    // 回车搜索
    document.getElementById('searchInput').addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
            search();
        }
    });

    // 点击外部关闭设置面板
    document.addEventListener('click', function(e) {
        const panel = document.getElementById('settingsPanel');
        const settingsButton = document.querySelector('button[onclick="toggleSettings(event)"]');
        
        if (!panel.contains(e.target) && !settingsButton.contains(e.target) && panel.classList.contains('show')) {
            panel.classList.remove('show');
        }
    });
    
    // 黄色内容过滤开关事件绑定
    const yellowFilterToggle = document.getElementById('yellowFilterToggle');
    if (yellowFilterToggle) {
        yellowFilterToggle.addEventListener('change', function(e) {
            siteStorage.setItem('yellowFilterEnabled', e.target.checked);
        });
    }
    
    // 广告过滤开关事件绑定
    const adFilterToggle = document.getElementById('adFilterToggle');
    if (adFilterToggle) {
        adFilterToggle.addEventListener('change', function(e) {
            siteStorage.setItem(PLAYER_CONFIG.adFilteringStorage, e.target.checked);
        });
    }
}

// 重置搜索区域
function resetSearchArea() {
    cancelSearch();
    document.getElementById('lightningPager').hidden = true;
    document.getElementById('searchStatus').textContent = '';
    // 清理搜索结果
    document.getElementById('results').innerHTML = '';
    document.getElementById('searchInput').value = '';
    
    // 恢复搜索区域的样式
    document.getElementById('searchArea').classList.add('flex-1');
    document.getElementById('searchArea').classList.remove('mb-8');
    document.getElementById('resultsArea').classList.add('hidden');
    
    // 确保页脚正确显示，移除相对定位
    const footer = document.querySelector('.footer');
    if (footer) {
        footer.style.position = '';
    }
}

// 获取自定义API信息
function getCustomApiInfo(customApiIndex) {
    const index = parseInt(customApiIndex);
    if (isNaN(index) || index < 0 || index >= customAPIs.length) {
        return null;
    }
    return customAPIs[index];
}

// 每个源完成后追加结果，避免慢源阻塞已返回的结果。
function appendSearchResults(items) {
    const fragment = document.createDocumentFragment();
    items.forEach(item => {
        const card = document.createElement('div');
        card.className = 'card-hover bg-[#111] rounded-lg overflow-hidden cursor-pointer transition-all hover:scale-[1.02] h-full';
        card.dataset.id = String(item.vod_id ?? '');
        card.dataset.name = String(item.vod_name || '未知视频');
        card.dataset.source = item.source_code;
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        const ads = API_SITES[item.source_code]?.sampledAds;
        const sourceLabel = item.source_name + (ads ? ' · ' + ads : '');
        card.setAttribute('aria-label', `${card.dataset.name}（${sourceLabel}）`);
        const openDetails = () => showDetails(card.dataset.id, card.dataset.name, card.dataset.source);
        card.addEventListener('click', openDetails);
        card.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openDetails();
            }
        });

        let cover = '';
        try {
            const url = new URL(item.vod_pic);
            if (url.protocol === 'http:' || url.protocol === 'https:') cover = url.href;
        } catch {}
        card.innerHTML = `
            <div class="md:flex">
                ${cover ? `
                <div class="md:w-1/4 relative overflow-hidden">
                    <div class="w-full h-40 md:h-full">
                        <img src="${escapeHtml(cover)}" alt="${escapeHtml(card.dataset.name)}"
                             class="w-full h-full object-cover transition-transform hover:scale-110" loading="lazy" decoding="async">
                        <div class="absolute inset-0 bg-gradient-to-t from-[#111] to-transparent opacity-60 pointer-events-none"></div>
                    </div>
                </div>` : ''}
                <div class="p-3 flex flex-col flex-grow ${cover ? 'md:w-3/4' : 'w-full'}">
                    <div class="flex-grow">
                        <h3 class="text-lg font-semibold mb-2 break-words">${escapeHtml(card.dataset.name)}</h3>
                        <div class="flex flex-wrap gap-1 mb-2">
                            ${item.type_name ? `<span class="text-xs py-0.5 px-1.5 rounded bg-opacity-20 bg-blue-500 text-blue-300">${escapeHtml(item.type_name)}</span>` : ''}
                            ${item.vod_year ? `<span class="text-xs py-0.5 px-1.5 rounded bg-opacity-20 bg-purple-500 text-purple-300">${escapeHtml(item.vod_year)}</span>` : ''}
                        </div>
                        <p class="text-gray-400 text-xs h-9 overflow-hidden">${escapeHtml(item.vod_remarks || '暂无介绍')}</p>
                    </div>
                    <div class="flex justify-between items-center mt-2 pt-2 border-t border-gray-800">
                        <span class="bg-[#222] text-xs px-2 py-1 rounded-full">${escapeHtml(sourceLabel)}</span>
                        <span class="text-xs text-gray-500">点击播放</span>
                    </div>
                </div>
            </div>`;
        card.querySelector('img')?.addEventListener('error', event => {
            const placeholder = event.target.parentNode;
            placeholder.classList.add('flex', 'items-center', 'justify-center', 'text-gray-500');
            placeholder.textContent = '暂无封面';
        }, { once: true });
        fragment.appendChild(card);
    });
    document.getElementById('results').appendChild(fragment);
}

async function search(browsePage = 0) {
    const browsing = browsePage > 0;
    const query = document.getElementById('searchInput').value.trim();
    if (!browsing && !query) {
        showToast('请输入搜索内容', 'info');
        return;
    }
    if (!browsing && query.length > SECURITY_CONFIG.maxQueryLength) {
        showToast(`搜索内容不能超过 ${SECURITY_CONFIG.maxQueryLength} 个字符`, 'info');
        return;
    }
    cancelSearch();
    const sources = searchSources().filter(id => !browsing || id === 'sdzy');
    const pager = document.getElementById('lightningPager');
    pager.hidden = !browsing || !sources.length;
    const category = Number(document.getElementById('lightningCategory').value);
    const prev = document.getElementById('lightningPrev');
    const next = document.getElementById('lightningNext');
    if (browsing) {
        prev.disabled = next.disabled = true;
        prev.onclick = () => search(browsePage - 1);
        next.onclick = () => search(browsePage + 1);
    }
    const results = document.getElementById('results');
    const status = document.getElementById('searchStatus');
    results.replaceChildren();
    document.getElementById('searchArea').classList.remove('flex-1');
    document.getElementById('searchArea').classList.add('mb-8');
    document.getElementById('resultsArea').classList.remove('hidden');
    if (sources.length === 0) {
        results.setAttribute('aria-busy', 'false');
        status.textContent = selectedAPIs.length
            ? '广告筛选后没有可用片源，请在设置中调整筛选或勾选其他片源。'
            : '请先在设置中勾选至少一个片源。';
        return;
    }

    const filtered = sources.length < selectedAPIs.length;
    const state = { controllers: new Set(), completed: 0, failed: [], count: 0 };
    activeSearch = state;
    results.setAttribute('aria-busy', 'true');
    const updateStatus = () => {
        if (browsing) {
            status.textContent = state.failed.length ? '闪电片单加载失败，请重试或切换分类。'
                : !state.completed ? '正在加载闪电资源…'
                : `闪电资源 · ${API_SITES.sdzy.categories[category]} · 第 ${browsePage}/${state.pages} 页 · ${state.count} 条`;
            return;
        }
        status.textContent = state.completed < sources.length
            ? `正在搜索 ${state.completed}/${sources.length} 个源，已找到 ${state.count} 条结果`
            : `搜索完成，找到 ${state.count} 条结果` + (state.failed.length ? `；${state.failed.length} 个源暂不可用：${state.failed.join('、')}` : '') +
                (filtered ? ' · 已应用广告筛选' : '') + (state.partial ? ' · 闪电部分片单加载失败' : '');
    };
    updateStatus();
    if (!browsing) saveSearchHistory(query);

    const banned = ['伦理片','门事件','萝莉少女','制服诱惑','国产传媒','cosplay','黑丝诱惑','无码','日本无码','有码','日本有码','SWAG','网红主播','色情片','同性片','福利视频','福利片'];
    await Promise.all(sources.map(async apiId => {
        let apiName = apiId;
        const controller = new AbortController();
        state.controllers.add(controller);
        // 超时覆盖响应体读取，避免响应头返回后 JSON 内容迟迟无法下载。
        const timeoutId = setTimeout(() => controller.abort(), AGGREGATED_SEARCH_CONFIG.timeout);
        try {
            const custom = apiId.startsWith('custom_') ? getCustomApiInfo(apiId.slice(7)) : null;
            const api = apiId.startsWith('custom_') ? custom : API_SITES[apiId];
            if (!api) throw new Error('无效的API源');
            apiName = api.name;
            const data = browsing
                ? await lightningPage(category, browsePage, controller.signal)
                : await searchCatalog(custom ? {api: custom.url} : api, query, controller.signal);
            if (activeSearch !== state) return;
            if (browsing) state.pages = data.pagecount;
            if (data.partial) state.partial = true;

            const yellowFilterEnabled = siteStorage.getItem('yellowFilterEnabled') === 'true';
            const items = data.list.filter(item => item && item.vod_id != null && (!api.mediaHost || parsePlaylist(item, api).length) && (
                !yellowFilterEnabled || !banned.some(keyword => String(item.type_name || '').includes(keyword))
            )).slice(0, Math.max(0, AGGREGATED_SEARCH_CONFIG.maxResults - state.count)).map(item => ({
                ...item, source_name: apiName, source_code: apiId
            }));
            if (!custom && !api.adult) searchEditions.push(...items);
            appendSearchResults(items);
            state.count += items.length;
        } catch (error) {
            if (activeSearch === state) {
                state.failed.push(apiName);
                console.warn(`API ${apiId} 搜索失败:`, error);
            }
        } finally {
            clearTimeout(timeoutId);
            state.controllers.delete(controller);
            if (activeSearch === state) {
                state.completed++;
                updateStatus();
            }
        }
    }));

    if (activeSearch !== state) return;
    activeSearch = null;
    results.setAttribute('aria-busy', 'false');
    if (browsing) {
        prev.disabled = browsePage <= 1;
        next.disabled = !state.pages || browsePage >= state.pages;
        if (!state.count && !state.failed.length) status.textContent += ' · 本页没有可播放条目，请翻页或换分类。';
        return;
    }
    if (state.count === 0) {
        const failedAll = state.failed.length === sources.length;
        const emptyTitle = state.failed.length ? '已响应的片源中没有匹配结果' : '没有找到匹配的结果';
        results.innerHTML = `
            <div class="col-span-full text-center py-16">
                <h3 class="text-lg font-medium text-gray-400">${failedAll ? '所选数据源暂时无法连接' : emptyTitle}</h3>
                <p class="mt-1 text-sm text-gray-500">${failedAll ? '请稍后重试，或在设置中更换数据源' : '请尝试其他关键词或更换数据源'}</p>
            </div>`;
    }
}

// 显示详情 - 修改为支持自定义API
async function showDetails(id, vod_name, sourceCode) {
    if (!id) {
        showToast('视频ID无效', 'error');
        return;
    }
    
    showLoading();
    try {
        let apiParams = '&source=' + encodeURIComponent(sourceCode);
        let source = API_SITES[sourceCode];
        let sourceId = sourceCode;
        if (sourceCode.startsWith('custom_')) {
            source = getCustomApiInfo(sourceCode.slice(7));
            if (!source) {
                showToast('自定义API配置无效', 'error');
                return;
            }
            apiParams = '&customApi=' + encodeURIComponent(source.url) + '&source=custom';
            // 自定义源的下标可能改变，使用接口地址区分同名来源。
            sourceId = source.url;
        }

        const response = await fetch('/api/detail?id=' + encodeURIComponent(id) + apiParams);
        
        const data = await response.json();
        
        // ...existing code for showing details...
        const modal = document.getElementById('modal');
        const modalTitle = document.getElementById('modalTitle');
        const modalContent = document.getElementById('modalContent');
        
        currentSourceName = source?.name || data.videoInfo?.source_name || '';
        currentSeriesKey = JSON.stringify([sourceId, String(id)]);
        currentDetail = {id, sourceCode, info: data.videoInfo, usedMirror: data.usedMirror};
        episodeLabels = Array.isArray(data.labels) ? data.labels : [];
        currentVideoTitle = vod_name || '未知视频';
        currentEpisodes = [];
        const sourceName = currentSourceName
            ? ` <span class="text-sm font-normal text-gray-400">(${escapeHtml(currentSourceName)})</span>` : '';
        modalTitle.innerHTML = `<span class="break-words">${escapeHtml(currentVideoTitle)}</span>${sourceName}`;

        if (data.episodes && data.episodes.length > 0) {
            // 安全处理集数URL
            const safeEpisodes = data.episodes.map(url => {
                try {
                    // 确保URL是有效的并且是http或https开头
                    return url && (url.startsWith('http://') || url.startsWith('https://'))
                        ? url
                        : '';
                } catch (e) {
                    return '';
                }
            }).filter(url => url); // 过滤掉空URL
            
            // 保存当前视频的所有集数
            currentEpisodes = safeEpisodes;
            episodesReversed = false; // 默认正序
            modalContent.innerHTML = `
                ${source?.optional ? '<p class="text-xs text-amber-300">补充线路可能缺集，仅显示收录的集数。遇到缺集会暂停连播。</p>' : ''}
                <div class="flex justify-end mb-2">
                    <button onclick="toggleEpisodeOrder()" class="px-4 py-2 bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 text-white font-semibold rounded-full shadow-lg hover:shadow-xl transition-all duration-300 transform hover:-translate-y-1 flex items-center justify-center space-x-2">
                        <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                            <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-11a1 1 0 10-2 0v3.586L7.707 9.293a1 1 0 00-1.414 1.414l3 3a1 1 0 001.414 0l3-3a1 1 0 00-1.414-1.414L11 10.586V7z" clip-rule="evenodd" />
                        </svg>
                        <span>倒序排列</span>
                    </button>
                </div>
                <div id="episodesGrid" class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                    ${renderEpisodes(vod_name)}
                </div>
            `;
        } else {
            modalContent.innerHTML = '<p class="text-center text-gray-400 py-8">没有找到可播放的视频</p>';
        }
        
        modal.classList.remove('hidden');
    } catch (error) {
        console.error('获取详情错误:', error);
        showToast('获取详情失败，请稍后重试', 'error');
    } finally {
        hideLoading();
    }
}

// 更新播放视频函数，修改为在新标签页中打开播放页面，并保存到历史记录
function playVideo(url, vod_name, episodeIndex = 0) {
    if (!url) {
        showToast('无效的视频链接', 'error');
        return;
    }
    
    const {id, sourceCode, info, usedMirror} = currentDetail || {};
    const routes = [];
    const allowed = new Set(searchSources());
    // 复用本次搜索已经返回的播放列表，不为每一集重搜所有网站。
    if (info && API_SITES[sourceCode] && !API_SITES[sourceCode].adult && episodeLabels.length === currentEpisodes.length) {
        for (const item of searchEditions) {
            const code = item.source_code;
            if (code === sourceCode || !allowed.has(code) || !sameEdition(info, item)) continue;
            const other = API_SITES[code];
            const urls = alignEpisodes(episodeLabels, parsePlaylist(item, other), other.optional || API_SITES[sourceCode].optional);
            if (urls?.some(Boolean) && !routes.some(route => route.code === code) && urls[episodeIndex] !== url) {
                routes.push({code, urls});
            }
        }
    }
    playbackState.open({
        title: vod_name || currentVideoTitle,
        sourceName: currentSourceName,
        sourceCode,
        seriesKey: currentSeriesKey,
        episodes: currentEpisodes,
        labels: episodeLabels,
        routes,
        mirror: API_SITES[sourceCode]?.mediaMirror ? {code: sourceCode, id, usedMirror} : null,
        index: episodeIndex,
        reversed: episodesReversed
    });
}

// 播放上一集
function playPreviousEpisode() {
    if (currentEpisodeIndex > 0) {
        const prevIndex = currentEpisodeIndex - 1;
        const prevUrl = currentEpisodes[prevIndex];
        playVideo(prevUrl, currentVideoTitle, prevIndex);
    }
}

// 播放下一集
function playNextEpisode() {
    if (currentEpisodeIndex < currentEpisodes.length - 1) {
        const nextIndex = currentEpisodeIndex + 1;
        const nextUrl = currentEpisodes[nextIndex];
        playVideo(nextUrl, currentVideoTitle, nextIndex);
    }
}

// 处理播放器加载错误
function handlePlayerError() {
    hideLoading();
    showToast('视频播放加载失败，请尝试其他视频源', 'error');
}

// 辅助函数用于渲染剧集按钮（使用当前的排序状态）
function renderEpisodes(vodName) {
    const episodes = episodesReversed ? [...currentEpisodes].reverse() : currentEpisodes;
    return episodes.map((episode, index) => {
        // 根据倒序状态计算真实的剧集索引
        const realIndex = episodesReversed ? currentEpisodes.length - 1 - index : index;
        return `
            <button id="episode-${realIndex}" onclick="playVideo(currentEpisodes[${realIndex}], currentVideoTitle, ${realIndex})"
                    class="px-4 py-2 bg-[#222] hover:bg-[#333] border border-[#333] rounded-lg transition-colors text-center episode-btn">
                第${episodeNumber(episodeLabels[realIndex]) || realIndex + 1}集
            </button>
        `;
    }).join('');
}

// 切换排序状态的函数
function toggleEpisodeOrder() {
    episodesReversed = !episodesReversed;
    // 重新渲染剧集区域，使用 currentVideoTitle 作为视频标题
    const episodesGrid = document.getElementById('episodesGrid');
    if (episodesGrid) {
        episodesGrid.innerHTML = renderEpisodes(currentVideoTitle);
    }
    
    // 更新按钮文本和箭头方向
    const toggleBtn = document.querySelector('button[onclick="toggleEpisodeOrder()"]');
    if (toggleBtn) {
        toggleBtn.querySelector('span').textContent = episodesReversed ? '正序排列' : '倒序排列';
        const arrowIcon = toggleBtn.querySelector('svg');
        if (arrowIcon) {
            arrowIcon.style.transform = episodesReversed ? 'rotate(180deg)' : 'rotate(0deg)';
        }
    }
}
