const { createProxyMiddleware } = require('http-proxy-middleware');

module.exports = function setupProxy(app) {
  const proxy = createProxyMiddleware({
    target: 'http://127.0.0.1:8000',
    changeOrigin: true,
  });

  app.use('/api/v1', (request, response, next) => {
    if (request.hostname !== 'localhost' && request.hostname !== '127.0.0.1') {
      return response.sendStatus(403);
    }

    return proxy(request, response, next);
  });
};
