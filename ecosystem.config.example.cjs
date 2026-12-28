/** PM2 示例：复制为 ecosystem.config.cjs 并填入真实密钥（该文件已在 .gitignore，切勿提交 GitHub） */
module.exports = {
  apps: [
    {
      name: "dongni-browse",
      script: "server/server.mjs",
      cwd: "/opt/dongni",
      autorestart: true,
      max_restarts: 10,
      env: {
        PORT: "8787",
        BROWSE_DATA_DIR: "/opt/dongni/server/data",
        // 公网部署必填：强随机字符串。未设置则 POST 接口对全网开放（见 server/README.md 部署安全）
        BROWSE_API_KEY: "请替换为你的密钥",
        // 生产环境勿开启：BROWSE_ADMIN_DEPLOY: "1",
        BROWSE_CRAWL_CONCURRENCY: "5",
        BROWSE_CRAWL_HOUR: "3"
      }
    }
  ]
};
