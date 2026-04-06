// 查看 Kiro 额度信息
import http from 'http';

const options = {
  hostname: 'localhost',
  port: 3000,
  path: '/admin/credentials/current',
  method: 'GET',
  headers: {
    'Authorization': 'Bearer dev-admin-token'
  }
};

console.log('正在查询凭证信息...\n');

const req = http.request(options, (res) => {
  let data = '';
  
  res.on('data', (chunk) => {
    data += chunk;
  });
  
  res.on('end', () => {
    try {
      const result = JSON.parse(data);
      console.log('当前凭证信息：');
      console.log(JSON.stringify(result, null, 2));
    } catch (e) {
      console.log('响应：', data);
    }
  });
});

req.on('error', (e) => {
  console.error(`请求错误: ${e.message}`);
});

req.end();

// 同时查询使用限制
console.log('正在查询使用额度...\n');

// 注意：需要先发送一个请求来触发 usage limits 的获取
// 或者可以通过 Kiro 客户端直接查询
setTimeout(() => {
  const usageOptions = {
    hostname: 'localhost',
    port: 3000,
    path: '/v1/models',
    method: 'GET',
    headers: {
      'Authorization': 'Bearer dev-api-key'
    }
  };

  const usageReq = http.request(usageOptions, (res) => {
    let data = '';
    res.on('data', (chunk) => { data += chunk; });
    res.on('end', () => {
      console.log('\n可用模型：');
      try {
        const models = JSON.parse(data);
        console.log(JSON.stringify(models, null, 2));
      } catch (e) {
        console.log(data);
      }
    });
  });

  usageReq.on('error', (e) => {
    console.error(`请求错误: ${e.message}`);
  });

  usageReq.end();
}, 1000);
