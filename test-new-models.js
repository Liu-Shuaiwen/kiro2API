// 测试新添加的模型
import http from 'http';

const models = [
  'deepseek-v3-2',
  'minimax-m2-5',
  'minimax-m2-1',
  'glm-5',
  'qwen3-coder-next'
];

async function testModel(model) {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify({
      model,
      messages: [{ role: 'user', content: '你好，请用一句话介绍你自己' }],
      stream: false
    });

    const options = {
      hostname: 'localhost',
      port: 3000,
      path: '/v1/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer dev-api-key',
        'Content-Length': Buffer.byteLength(postData)
      }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          if (result.choices && result.choices[0]) {
            resolve({
              model,
              success: true,
              response: result.choices[0].message.content.substring(0, 100)
            });
          } else if (result.error) {
            resolve({
              model,
              success: false,
              error: result.error.message
            });
          } else {
            resolve({
              model,
              success: false,
              error: 'Unknown response format'
            });
          }
        } catch (e) {
          resolve({
            model,
            success: false,
            error: e.message
          });
        }
      });
    });

    req.on('error', (e) => {
      resolve({
        model,
        success: false,
        error: e.message
      });
    });

    req.write(postData);
    req.end();
  });
}

async function runTests() {
  console.log('开始测试新添加的模型...\n');
  
  for (const model of models) {
    console.log(`测试 ${model}...`);
    const result = await testModel(model);
    
    if (result.success) {
      console.log(`✅ ${model}: 成功`);
      console.log(`   响应: ${result.response}...\n`);
    } else {
      console.log(`❌ ${model}: 失败`);
      console.log(`   错误: ${result.error}\n`);
    }
    
    // 等待一下避免请求过快
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  
  console.log('测试完成！');
}

runTests().catch(console.error);
