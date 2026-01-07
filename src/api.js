import axios from "axios";

// 本地开发用（.env 里配置 VITE_API_BASE=http://127.0.0.1:8000）
const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";

// GitHub Pages 最简单判断：域名包含 github.io
const IS_PAGES = window.location.hostname.includes("github.io");

// 静态 JSON 的路径（要加 BASE_URL，适配 base: "/fertility-dashboard/"）
function staticUrl(path) {
  return `${import.meta.env.BASE_URL}${path}`; // BASE_URL 自带末尾 /
}

const http = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
});

export function getPing() {
  if (IS_PAGES) {
    // 线上静态展示时，ping 没意义，给个“假的 ok”
    return Promise.resolve({ data: { msg: "ok (static mode)" } });
  }
  return http.get("/ping");
}

export function getFilters() {
  if (IS_PAGES) {
    // 线上展示：读静态 filters.json；没有也能跑（返回空筛选）
    return axios
      .get(staticUrl("demo/filters.json"))
      .catch(() => ({
        data: { years: [], countries: [], indicators: [], ageGroups: [] },
      }));
  }
  return http.get("/filters");
}

/**
 * params 可传：
 * { topN, year, countries, indicators, age_groups }
 * 其中 countries/indicators/age_groups 都用英文逗号拼接字符串
 */
export function getCharts(params = {}) {
  if (IS_PAGES) {
    // 线上展示：读静态 charts.json，不依赖后端
    return axios.get(staticUrl("demo/charts.json"));
  }
  return http.get("/charts", { params });
}


