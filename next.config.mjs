export default {
  async rewrites() {
    return process.env.VERCEL
      ? []
      : [{ source: "/api", destination: "http://127.0.0.1:8000/api" }];
  },
};
