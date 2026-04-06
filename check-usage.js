// 直接调用 Kiro 客户端查询使用额度
import { createRuntime } from './dist/src/server.js';

async function checkUsage() {
  try {
    console.log('正在查询 Kiro 使用额度...\n');
    
    const runtime = createRuntime();
    const usageLimits = await runtime.services.kiroClient.getUsageLimits();
    
    console.log('使用额度信息：');
    console.log(JSON.stringify(usageLimits, null, 2));
    
  } catch (error) {
    console.error('查询失败：', error.message);
    if (error.details) {
      console.error('详细信息：', error.details);
    }
  }
}

checkUsage();
