import axios from "axios";

// GitHub Pages 会把 public/* 原样发布到站点根目录（带 base 前缀）
// import.meta.env.BASE_URL 在你的项目里就是 "/fertility-dashboard/"
const BASE_URL = import.meta.env.BASE_URL || "/";

// 你如果本地有后端，仍然可以走后端；如果没配，就走静态 JSON（用于 GitHub Pages）
const API_BASE = import.meta.env.VITE_API_BASE; // 例如 http://127.0.0.1:8000
const isGithubPages = typeof window !== "undefined" && window.location.hostname.endsWith("github.io");

// 生产部署（GitHub Pages）优先用静态文件；本地开发默认用后端
const useStatic = isGithubPages || !API_BASE;

const http = axios.create({
  baseURL: API_BASE || "",
  timeout: 30000,
});

export function getPing() {
  if (useStatic) return Promise.resolve({ data: { ok: true, mode: "static" } });
  return http.get("/ping");
}

export function getFilters() {
  if (useStatic) return axios.get(`${BASE_URL}filters.json`);
  return http.get("/filters");
}

/**
 * params 可传：
 * { topN, year, countries, indicators, age_groups }
 * 静态模式下 params 只是“形式上保留”，实际读 charts.json
 */
export function getCharts(params = {}) {
  if (useStatic) return axios.get(`${BASE_URL}charts.json`);
  return http.get("/charts", { params });
}

