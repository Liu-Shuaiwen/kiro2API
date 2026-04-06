// Kiro2API 管理面板 JavaScript

const API_BASE = window.location.origin;
const API_KEY = 'dev-api-key';
const ADMIN_TOKEN = 'dev-admin-token';

// 工具函数
function showAlert(elementId, message, type = 'info') {
    const alertDiv = document.getElementById(elementId);
    alertDiv.innerHTML = `<div class="alert alert-${type}">${message}</div>`;
    setTimeout(() => {
        alertDiv.innerHTML = '';
    }, 5000);
}

function formatDate(timestamp) {
    if (!timestamp) return '-';
    const date = new Date(timestamp * 1000);
    return date.toLocaleString('zh-CN');
}

function formatDateISO(isoString) {
    if (!isoString) return '-';
    const date = new Date(isoString);
    return date.toLocaleString('zh-CN');
}

// 切换标签页
function switchTab(tabName) {
    document.querySelectorAll('.tab').forEach(tab => tab.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
    
    event.target.classList.add('active');
    document.getElementById(`${tabName}-tab`).classList.add('active');
}

// 刷新系统状态
async function refreshStatus() {
    try {
        // 检查服务器健康状态
        const healthRes = await fetch(`${API_BASE}/health`);
        const health = await healthRes.json();
        
        const serverStatusEl = document.getElementById('serverStatus');
        serverStatusEl.classList.add('success');
        serverStatusEl.querySelector('.value').textContent = '✅ 运行中';

        // 获取凭证信息
        const credRes = await fetch(`${API_BASE}/admin/credentials/current`, {
            headers: { 'Authorization': `Bearer ${ADMIN_TOKEN}` }
        });
        
        if (credRes.ok) {
            const credData = await credRes.json();
            const cred = credData.credential;
            
            const authStatusEl = document.getElementById('authStatus');
            authStatusEl.classList.add('success');
            authStatusEl.querySelector('.value').textContent = '✅ 已认证';
            
            document.getElementById('tokenExpiry').querySelector('.value').textContent = 
                formatDateISO(cred.expiresAt);
            
            document.getElementById('regionStatus').querySelector('.value').textContent = 
                cred.region || 'us-east-1';
            
            showAlert('statusAlert', '✅ 状态刷新成功', 'success');
        } else {
            const authStatusEl = document.getElementById('authStatus');
            authStatusEl.classList.add('error');
            authStatusEl.querySelector('.value').textContent = '❌ 未认证';
            showAlert('statusAlert', '⚠️ 未找到有效凭证，请先进行认证', 'error');
        }
    } catch (error) {
        showAlert('statusAlert', `❌ 刷新失败: ${error.message}`, 'error');
    }
}

// 刷新使用额度
async function refreshUsage() {
    try {
        const res = await fetch(`${API_BASE}/admin/usage`, {
            headers: { 'Authorization': `Bearer ${ADMIN_TOKEN}` }
        });
        
        if (res.ok) {
            const data = await res.json();
            
            // 解析订阅信息
            if (data.subscriptionInfo) {
                document.getElementById('subscriptionType').textContent = 
                    data.subscriptionInfo.subscriptionTitle || '-';
            }
            
            // 解析使用情况
            if (data.usageBreakdownList && data.usageBreakdownList.length > 0) {
                const usage = data.usageBreakdownList[0];
                const freeTrialInfo = usage.freeTrialInfo;
                
                if (freeTrialInfo) {
                    const used = freeTrialInfo.currentUsageWithPrecision || freeTrialInfo.currentUsage;
                    const limit = freeTrialInfo.usageLimitWithPrecision || freeTrialInfo.usageLimit;
                    const remaining = limit - used;
                    
                    document.getElementById('usedCredits').textContent = `${used} / ${limit}`;
                    document.getElementById('remainingCredits').textContent = remaining.toFixed(1);
                    
                    if (freeTrialInfo.freeTrialExpiry) {
                        document.getElementById('trialExpiry').textContent = 
                            formatDate(freeTrialInfo.freeTrialExpiry);
                    }
                    
                    const usedPercent = (used / limit * 100).toFixed(1);
                    document.getElementById('usageProgress').innerHTML = `
                        <div class="progress-bar">
                            <div class="progress-fill" style="width: ${usedPercent}%">
                                ${usedPercent}%
                            </div>
                        </div>
                    `;
                }
            }
            
            showAlert('usageAlert', '✅ 额度刷新成功', 'success');
        } else {
            showAlert('usageAlert', '❌ 获取额度失败', 'error');
        }
    } catch (error) {
        showAlert('usageAlert', `❌ 刷新失败: ${error.message}`, 'error');
    }
}

// 开始 Social OAuth 认证
async function startSocialAuth() {
    const provider = document.getElementById('oauthProvider').value;
    const providerName = provider === 'github' ? 'Github' : 'Google';
    
    try {
        showAlert('authAlert', '🔄 正在启动认证流程...', 'info');
        
        const res = await fetch(`${API_BASE}/admin/auth/kiro/social/start`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${ADMIN_TOKEN}`
            },
            body: JSON.stringify({ provider: providerName })
        });
        
        const data = await res.json();
        
        if (data.authUrl) {
            showAlert('authAlert', `✅ 认证 URL 已生成，正在打开浏览器...`, 'success');
            window.open(data.authUrl, '_blank');
            
            // 开始轮询任务状态
            if (data.taskId) {
                pollAuthTask(data.taskId);
            }
        } else {
            showAlert('authAlert', `❌ 认证失败: ${JSON.stringify(data)}`, 'error');
        }
    } catch (error) {
        showAlert('authAlert', `❌ 请求失败: ${error.message}`, 'error');
    }
}

// 开始 Builder ID 认证
async function startBuilderIdAuth() {
    const startUrl = document.getElementById('startUrl').value;
    
    try {
        showAlert('authAlert', '🔄 正在启动认证流程...', 'info');
        
        const res = await fetch(`${API_BASE}/admin/auth/kiro/builder-id/start`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${ADMIN_TOKEN}`
            },
            body: JSON.stringify({ startUrl })
        });
        
        const data = await res.json();
        
        if (data.authUrl) {
            showAlert('authAlert', `✅ 认证 URL 已生成，正在打开浏览器...`, 'success');
            window.open(data.authUrl, '_blank');
            
            if (data.taskId) {
                pollAuthTask(data.taskId);
            }
        } else {
            showAlert('authAlert', `❌ 认证失败: ${JSON.stringify(data)}`, 'error');
        }
    } catch (error) {
        showAlert('authAlert', `❌ 请求失败: ${error.message}`, 'error');
    }
}

// 轮询认证任务状态
async function pollAuthTask(taskId) {
    let attempts = 0;
    const maxAttempts = 60; // 最多轮询 60 次（5 分钟）
    
    const interval = setInterval(async () => {
        attempts++;
        
        try {
            const res = await fetch(`${API_BASE}/admin/auth/tasks/${taskId}`, {
                headers: { 'Authorization': `Bearer ${ADMIN_TOKEN}` }
            });
            
            const task = await res.json();
            
            if (task.status === 'completed') {
                clearInterval(interval);
                showAlert('authAlert', '✅ 认证成功！正在刷新状态...', 'success');
                setTimeout(() => refreshStatus(), 1000);
            } else if (task.status === 'failed') {
                clearInterval(interval);
                showAlert('authAlert', `❌ 认证失败: ${task.error || '未知错误'}`, 'error');
            } else if (attempts >= maxAttempts) {
                clearInterval(interval);
                showAlert('authAlert', '⚠️ 认证超时，请重试', 'error');
            }
        } catch (error) {
            console.error('轮询错误:', error);
        }
    }, 5000); // 每 5 秒检查一次
}

// 刷新访问令牌
async function refreshToken() {
    try {
        showAlert('authAlert', '🔄 正在刷新令牌...', 'info');
        
        const res = await fetch(`${API_BASE}/admin/credentials/refresh`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${ADMIN_TOKEN}` }
        });
        
        const data = await res.json();
        
        if (res.ok) {
            showAlert('authAlert', '✅ 令牌刷新成功！', 'success');
            setTimeout(() => refreshStatus(), 1000);
        } else {
            showAlert('authAlert', `❌ 刷新失败: ${JSON.stringify(data)}`, 'error');
        }
    } catch (error) {
        showAlert('authAlert', `❌ 请求失败: ${error.message}`, 'error');
    }
}

// 测试 API
async function testAPI() {
    const model = document.getElementById('testModel').value;
    const message = document.getElementById('testMessage').value;
    const stream = document.getElementById('testStream').checked;
    const outputEl = document.getElementById('testOutput');
    
    outputEl.textContent = '🔄 正在发送请求...\n\n';
    
    try {
        const res = await fetch(`${API_BASE}/v1/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${API_KEY}`
            },
            body: JSON.stringify({
                model,
                messages: [{ role: 'user', content: message }],
                stream
            })
        });
        
        if (!stream) {
            const data = await res.json();
            if (data.choices && data.choices[0]) {
                // 格式化非流式响应
                outputEl.textContent = `📝 模型: ${data.model}\n`;
                outputEl.textContent += `⏱️  耗时: ${new Date().toLocaleTimeString()}\n`;
                outputEl.textContent += `\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
                outputEl.textContent += data.choices[0].message.content;
                outputEl.textContent += `\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
                outputEl.textContent += `📊 使用情况:\n`;
                outputEl.textContent += `   输入 tokens: ${data.usage.prompt_tokens}\n`;
                outputEl.textContent += `   输出 tokens: ${data.usage.completion_tokens}\n`;
                outputEl.textContent += `   总计 tokens: ${data.usage.total_tokens}`;
            } else {
                outputEl.textContent = JSON.stringify(data, null, 2);
            }
            showAlert('testAlert', '✅ 请求成功', 'success');
        } else {
            // 流式响应处理
            outputEl.textContent = `📝 模型: ${model}\n`;
            outputEl.textContent += `⏱️  开始时间: ${new Date().toLocaleTimeString()}\n`;
            outputEl.textContent += `\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
            
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let contentStarted = false;
            let fullContent = '';
            let usageInfo = null;
            
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                
                const chunk = decoder.decode(value);
                const lines = chunk.split('\n');
                
                for (const line of lines) {
                    if (line.startsWith('data: ')) {
                        const data = line.slice(6);
                        if (data === '[DONE]') {
                            continue;
                        }
                        
                        try {
                            const json = JSON.parse(data);
                            if (json.choices && json.choices[0]) {
                                const delta = json.choices[0].delta;
                                if (delta.content) {
                                    if (!contentStarted) {
                                        contentStarted = true;
                                    }
                                    fullContent += delta.content;
                                    // 只更新内容部分
                                    const header = outputEl.textContent.split('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n')[0];
                                    outputEl.textContent = header + '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n' + fullContent;
                                    outputEl.scrollTop = outputEl.scrollHeight;
                                }
                                
                                // 保存使用情况信息
                                if (json.usage) {
                                    usageInfo = json.usage;
                                }
                            }
                        } catch (e) {
                            // 忽略解析错误
                        }
                    }
                }
            }
            
            // 添加结束信息
            outputEl.textContent += `\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
            outputEl.textContent += `✅ 完成时间: ${new Date().toLocaleTimeString()}\n`;
            
            if (usageInfo) {
                outputEl.textContent += `\n📊 使用情况:\n`;
                outputEl.textContent += `   输入 tokens: ${usageInfo.prompt_tokens || 0}\n`;
                outputEl.textContent += `   输出 tokens: ${usageInfo.completion_tokens || 0}\n`;
                outputEl.textContent += `   总计 tokens: ${usageInfo.total_tokens || 0}`;
            }
            
            outputEl.scrollTop = outputEl.scrollHeight;
            showAlert('testAlert', '✅ 流式响应完成', 'success');
        }
    } catch (error) {
        outputEl.textContent = `❌ 错误: ${error.message}`;
        showAlert('testAlert', `❌ 请求失败: ${error.message}`, 'error');
    }
}

// 清空测试输出
function clearTestOutput() {
    document.getElementById('testOutput').textContent = '等待测试...';
}

// 复制测试输出
async function copyTestOutput() {
    const output = document.getElementById('testOutput').textContent;
    try {
        await navigator.clipboard.writeText(output);
        showAlert('testAlert', '✅ 已复制到剪贴板', 'success');
    } catch (error) {
        showAlert('testAlert', '❌ 复制失败: ' + error.message, 'error');
    }
}

// 加载可用模型
async function loadModels() {
    try {
        const res = await fetch(`${API_BASE}/v1/models`, {
            headers: { 'Authorization': `Bearer ${API_KEY}` }
        });
        
        const data = await res.json();
        const modelsListEl = document.getElementById('modelsList');
        
        if (data.data && data.data.length > 0) {
            // 按模型系列分组
            const modelGroups = {
                'Claude': [],
                'DeepSeek': [],
                'MiniMax': [],
                'GLM': [],
                'Qwen': []
            };
            
            data.data.forEach(model => {
                if (model.id.startsWith('claude')) {
                    modelGroups['Claude'].push(model);
                } else if (model.id.startsWith('deepseek')) {
                    modelGroups['DeepSeek'].push(model);
                } else if (model.id.startsWith('minimax')) {
                    modelGroups['MiniMax'].push(model);
                } else if (model.id.startsWith('glm')) {
                    modelGroups['GLM'].push(model);
                } else if (model.id.startsWith('qwen')) {
                    modelGroups['Qwen'].push(model);
                }
            });
            
            let html = '';
            for (const [group, models] of Object.entries(modelGroups)) {
                if (models.length > 0) {
                    models.forEach(model => {
                        const contextSize = (model.context_window / 1000).toFixed(0);
                        html += `
                            <div class="model-item" onclick="selectModel('${model.id}')" title="点击选择此模型">
                                <strong>${model.id}</strong>
                                <small>${contextSize}K tokens</small>
                            </div>
                        `;
                    });
                }
            }
            
            modelsListEl.innerHTML = html;
        }
    } catch (error) {
        document.getElementById('modelsList').innerHTML = 
            `<div class="model-item" style="background: #dc3545;">加载失败: ${error.message}</div>`;
    }
}

// 选择模型
function selectModel(modelId) {
    document.getElementById('testModel').value = modelId;
    showAlert('testAlert', `✅ 已选择模型: ${modelId}`, 'success');
    // 滚动到测试区域
    document.querySelector('#testModel').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// 页面加载时初始化
window.addEventListener('DOMContentLoaded', () => {
    refreshStatus();
    refreshUsage();
    loadModels();
    refreshCloudflaredStatus();
});

// Cloudflared 相关函数
async function refreshCloudflaredStatus() {
    try {
        const res = await fetch(`${API_BASE}/admin/cloudflared/status`, {
            headers: { 'Authorization': `Bearer ${ADMIN_TOKEN}` }
        });
        
        if (res.ok) {
            const status = await res.json();
            updateCloudflaredUI(status);
        } else {
            // Cloudflared 未启用
            document.getElementById('tunnelStatus').textContent = '未启用';
            document.getElementById('tunnelUrl').textContent = '-';
        }
    } catch (error) {
        console.error('获取 Cloudflared 状态失败:', error);
    }
}

function updateCloudflaredUI(status) {
    const statusEl = document.getElementById('tunnelStatus');
    const urlEl = document.getElementById('tunnelUrl');
    const startBtn = document.getElementById('startTunnelBtn');
    const stopBtn = document.getElementById('stopTunnelBtn');
    
    if (status.running) {
        statusEl.textContent = '✅ 运行中';
        statusEl.style.color = '#28a745';
        urlEl.innerHTML = status.url 
            ? `<a href="${status.url}" target="_blank">${status.url}</a>` 
            : '等待 URL...';
        startBtn.disabled = true;
        stopBtn.disabled = false;
    } else {
        statusEl.textContent = status.error ? `❌ 错误: ${status.error}` : '⭕ 未运行';
        statusEl.style.color = status.error ? '#dc3545' : '#6c757d';
        urlEl.textContent = '-';
        startBtn.disabled = false;
        stopBtn.disabled = true;
    }
}

async function startTunnel() {
    try {
        showAlert('tunnelAlert', '🔄 正在启动隧道...', 'info');
        
        const res = await fetch(`${API_BASE}/admin/cloudflared/start`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${ADMIN_TOKEN}` }
        });
        
        const status = await res.json();
        
        if (res.ok && status.running) {
            showAlert('tunnelAlert', `✅ 隧道启动成功！URL: ${status.url}`, 'success');
            updateCloudflaredUI(status);
        } else {
            showAlert('tunnelAlert', `❌ 启动失败: ${status.error || '未知错误'}`, 'error');
        }
    } catch (error) {
        showAlert('tunnelAlert', `❌ 请求失败: ${error.message}`, 'error');
    }
}

async function stopTunnel() {
    try {
        showAlert('tunnelAlert', '🔄 正在停止隧道...', 'info');
        
        const res = await fetch(`${API_BASE}/admin/cloudflared/stop`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${ADMIN_TOKEN}` }
        });
        
        if (res.ok) {
            showAlert('tunnelAlert', '✅ 隧道已停止', 'success');
            await refreshCloudflaredStatus();
        } else {
            showAlert('tunnelAlert', '❌ 停止失败', 'error');
        }
    } catch (error) {
        showAlert('tunnelAlert', `❌ 请求失败: ${error.message}`, 'error');
    }
}

async function copyTunnelUrl() {
    const urlEl = document.getElementById('tunnelUrl');
    const url = urlEl.textContent;
    
    if (url === '-' || url === '等待 URL...') {
        showAlert('tunnelAlert', '⚠️ 没有可复制的 URL', 'error');
        return;
    }
    
    try {
        await navigator.clipboard.writeText(url);
        showAlert('tunnelAlert', '✅ URL 已复制到剪贴板', 'success');
    } catch (error) {
        showAlert('tunnelAlert', '❌ 复制失败: ' + error.message, 'error');
    }
}
