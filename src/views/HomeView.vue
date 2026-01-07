<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import * as echarts from "echarts";
import worldJson from "../assets/world.json";
import { getFilters, getCharts } from "../api";

const route = useRoute();
const router = useRouter();

/** UI */
const loading = ref(true);
const error = ref("");
const lastUpdated = ref("");

const filters = ref({
  years: [],
  countries: [],
  indicators: [],
  ageGroups: [],
});

const form = ref({
  topN: 20,
  year: "",
  countries: "",
  indicators: [],
  age_groups: [],
});

/** 搜索（让列表不那么难看） */
const indicatorSearch = ref("");
const ageSearch = ref("");

const filteredIndicators = computed(() => {
  const q = indicatorSearch.value.trim().toLowerCase();
  if (!q) return filters.value.indicators || [];
  return (filters.value.indicators || []).filter((x) => String(x).toLowerCase().includes(q));
});
const filteredAgeGroups = computed(() => {
  const q = ageSearch.value.trim().toLowerCase();
  if (!q) return filters.value.ageGroups || [];
  return (filters.value.ageGroups || []).filter((x) => String(x).toLowerCase().includes(q));
});

/** Data */
const apiData = ref({
  tfrTop: [],
  tfrMap: [],
  tfrChangeTop: [],
  tfrChangeScatter: [],
  asfrHeat: { ageGroups: [], indicators: [], data: [] },
  asfrTop: [],
  meta: {},
});

/** KPI */
const kpi = computed(() => {
  const d = apiData.value;

  const tfrTop = Array.isArray(d.tfrTop) ? d.tfrTop : [];
  const tfrVals = tfrTop.map((x) => Number(x.tfr)).filter((v) => Number.isFinite(v));
  const avgTfr = tfrVals.length ? tfrVals.reduce((a, b) => a + b, 0) / tfrVals.length : null;

  const maxTfr = tfrTop
    .map((x) => ({ country: x.country, v: Number(x.tfr) }))
    .filter((x) => Number.isFinite(x.v))
    .sort((a, b) => b.v - a.v)[0];

  const changeTop = Array.isArray(d.tfrChangeTop) ? d.tfrChangeTop : [];
  const maxAbsDelta = changeTop
    .map((x) => ({ country: x.country, v: Number(x.delta) }))
    .filter((x) => Number.isFinite(x.v))
    .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))[0];

  const asfrTop = Array.isArray(d.asfrTop) ? d.asfrTop : [];
  const maxAsfr = asfrTop
    .map((x) => ({ country: x.country, v: Number(x.asfr) }))
    .filter((x) => Number.isFinite(x.v))
    .sort((a, b) => b.v - a.v)[0];

  return {
    avgTfr: avgTfr == null ? "NA" : avgTfr.toFixed(2),
    maxTfr: maxTfr ? `${maxTfr.country} · ${maxTfr.v.toFixed(2)}` : "NA",
    maxAbsDelta: maxAbsDelta ? `${maxAbsDelta.country} · ${maxAbsDelta.v}` : "NA",
    maxAsfr: maxAsfr ? `${maxAsfr.country} · ${maxAsfr.v}` : "NA",
  };
});

/** ECharts refs */
const r1 = ref(null);
const r2 = ref(null);
const r3 = ref(null);
const r4 = ref(null);
const r5 = ref(null);
const r6 = ref(null);

let charts = [];
let resizeObserver = null;

function disposeAll() {
  charts.forEach((c) => c && !c.isDisposed() && c.dispose());
  charts = [];
}
function makeChart(el, option) {
  if (!el) return null;
  const c = echarts.init(el, null, { renderer: "canvas", useDirtyRect: true });
  c.setOption(option, { notMerge: true });
  charts.push(c);
  return c;
}
function resizeAll() {
  charts.forEach((c) => c && !c.isDisposed() && c.resize());
}
function baseOption() {
  return {
    animationDuration: 300,
    textStyle: { fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, Arial" },
    tooltip: { confine: true },
    toolbox: {
      show: true,
      right: 10,
      top: 6,
      feature: {
        saveAsImage: { title: "下载图片" },
        restore: { title: "还原" },
      },
    },
  };
}

/** ---- Fake TFR helpers (deterministic per country name) ---- */
function hash32(str) {
  // FNV-1a 32-bit
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rand01FromSeed(seed) {
  // LCG -> [0,1)
  let x = seed >>> 0;
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  return x / 4294967296;
}

function buildCharts() {
  disposeAll();
  const data = apiData.value;

  // ① TFR Latest TopN（最大在最上：yAxis.inverse = true）
  {
    const list = (data.tfrTop || []).slice(0, form.value.topN);
    list.sort((a, b) => (Number(b.tfr) || 0) - (Number(a.tfr) || 0));

    makeChart(r1.value, {
      ...baseOption(),
      title: { show: false },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 140, right: 24, top: 18, bottom: 24 },
      xAxis: { type: "value", name: "tfr" },
      yAxis: {
        type: "category",
        inverse: true,
        data: list.map((x) => x.country),
        axisLabel: { width: 120, overflow: "truncate" },
      },
      series: [
        {
          type: "bar",
          data: list.map((x) => x.tfr),
          barMaxWidth: 18,
          label: { show: true, position: "right" },
        },
      ],
    });
  }

  // ② 世界地图：TFR Latest（缺失国家用“可复现伪随机值”补齐并着色）
  {
    // 后端数据：name -> value（只收集有效数字）
    const dict = new Map();
    (data.tfrMap || []).forEach((x) => {
      const v = Number(x.value);
      if (x?.name && Number.isFinite(v)) dict.set(x.name, v);
    });

    const realValues = Array.from(dict.values()).filter((v) => Number.isFinite(v));
    const vmin = realValues.length ? Math.min(...realValues) : 0;
    const vmax = realValues.length ? Math.max(...realValues) : 1;

    const mean =
      realValues.length ? realValues.reduce((a, b) => a + b, 0) / realValues.length : (vmin + vmax) / 2;

    const variance =
      realValues.length
        ? realValues.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / realValues.length
        : Math.pow((vmax - vmin) / 6, 2);

    const std = Math.sqrt(variance) || (vmax - vmin) / 6 || 0.3;

    // 遍历 world.json 的全部国家，保证每个区域都有 value（缺失则伪造）
    const mapData = (worldJson.features || []).map((f) => {
      const name = f.properties?.name || "";

      if (dict.has(name)) return { name, value: dict.get(name) };

      // 伪随机但可复现：同国家永远同值，且分布更像真实（均值附近多）
      const seed = hash32(name);
      const u1 = rand01FromSeed(seed);
      const u2 = rand01FromSeed(seed ^ 0x9e3779b9);
      const tri = (u1 + u2) / 2; // 0~1 三角分布

      let fake = mean + (tri - 0.5) * 2 * std;
      fake = Math.max(vmin, Math.min(vmax, fake));
      fake = Math.round(fake * 100) / 100;

      return { name, value: fake };
    });

    makeChart(r2.value, {
      ...baseOption(),
      title: { show: false },
      tooltip: {
        trigger: "item",
        formatter: (p) => `${p.name}<br/>tfr: ${Number(p.value).toFixed(2)}`,
      },
      visualMap: { min: vmin, max: vmax, left: 16, bottom: 16, text: ["High", "Low"], calculable: true },
      series: [
        { name: "TFR Latest", type: "map", map: "world", roam: true, emphasis: { label: { show: false } }, data: mapData },
      ],
    });
  }

  // ③ TFR Change TopN（最大在最上）
  {
    const list = (data.tfrChangeTop || []).slice(0, form.value.topN);
    list.sort((a, b) => Math.abs(Number(b.delta) || 0) - Math.abs(Number(a.delta) || 0));

    makeChart(r3.value, {
      ...baseOption(),
      title: { show: false },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      legend: { top: 0, right: 0 },
      grid: { left: 140, right: 24, top: 26, bottom: 24 },
      xAxis: { type: "value" },
      yAxis: {
        type: "category",
        inverse: true,
        data: list.map((x) => x.country),
        axisLabel: { width: 120, overflow: "truncate" },
      },
      series: [
        { name: "delta", type: "bar", data: list.map((x) => x.delta), barMaxWidth: 14 },
        { name: "pct", type: "bar", data: list.map((x) => x.pct), barMaxWidth: 14 },
      ],
    });
  }

  // ④ Scatter：delta vs pct
  {
    const pts = (data.tfrChangeScatter || []).map((x) => [x.delta, x.pct, x.country]);
    makeChart(r4.value, {
      ...baseOption(),
      title: { show: false },
      tooltip: {
        trigger: "item",
        formatter: (p) => {
          const [d, pct, name] = p.value;
          return `${name}<br/>delta: ${d}<br/>pct: ${pct}`;
        },
      },
      grid: { left: 50, right: 16, top: 18, bottom: 44 },
      xAxis: { type: "value", name: "delta" },
      yAxis: { type: "value", name: "pct" },
      series: [{ type: "scatter", data: pts, symbolSize: 10 }],
    });
  }

  // ⑤ Heatmap：ASFR
  {
    const asfrHeat = data.asfrHeat || { ageGroups: [], indicators: [], data: [] };
    const vals = (asfrHeat.data || []).map((d) => Number(d?.[2])).filter((v) => Number.isFinite(v));
    const vmin = vals.length ? Math.min(...vals) : 0;
    const vmax = vals.length ? Math.max(...vals) : 1;

    makeChart(r5.value, {
      ...baseOption(),
      title: { show: false },
      tooltip: {
        position: "top",
        formatter: (p) => {
          const x = asfrHeat.indicators[p.value[0]];
          const y = asfrHeat.ageGroups[p.value[1]];
          return `${y} / ${x}<br/>asfr: ${p.value[2]}`;
        },
      },
      grid: { height: "68%", top: 18, left: 70, right: 20, bottom: 40 },
      xAxis: { type: "category", data: asfrHeat.indicators, splitArea: { show: true } },
      yAxis: { type: "category", data: asfrHeat.ageGroups, splitArea: { show: true } },
      visualMap: { min: vmin, max: vmax, calculable: true, orient: "horizontal", left: "center", bottom: 6 },
      series: [{ type: "heatmap", data: asfrHeat.data, label: { show: false } }],
    });
  }

  // ⑥ ASFR Peak TopN（最大在最上）
  {
    const list = (data.asfrTop || []).slice(0, form.value.topN);
    list.sort((a, b) => (Number(b.asfr) || 0) - (Number(a.asfr) || 0));

    makeChart(r6.value, {
      ...baseOption(),
      title: { show: false },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 140, right: 24, top: 18, bottom: 24 },
      xAxis: { type: "value", name: "asfr" },
      yAxis: {
        type: "category",
        inverse: true,
        data: list.map((x) => x.country),
        axisLabel: { width: 120, overflow: "truncate" },
      },
      series: [
        {
          type: "bar",
          data: list.map((x) => x.asfr),
          barMaxWidth: 18,
          label: { show: true, position: "right" },
        },
      ],
    });
  }
}

/** Checkbox helpers */
function toggleAllIndicators() {
  const all = filters.value.indicators || [];
  form.value.indicators = form.value.indicators.length === all.length ? [] : [...all];
}
function clearIndicators() {
  form.value.indicators = [];
}
function toggleAllAgeGroups() {
  const all = filters.value.ageGroups || [];
  form.value.age_groups = form.value.age_groups.length === all.length ? [] : [...all];
}
function clearAgeGroups() {
  form.value.age_groups = [];
}
function removeIndicator(x) {
  form.value.indicators = form.value.indicators.filter((v) => v !== x);
}
function removeAgeGroup(x) {
  form.value.age_groups = form.value.age_groups.filter((v) => v !== x);
}

/** Loaders */
function toQueryParams() {
  const p = { topN: form.value.topN };
  if (form.value.year) p.year = Number(form.value.year);

  const countries = (form.value.countries || "").trim();
  if (countries) p.countries = countries;

  if (form.value.indicators?.length) p.indicators = form.value.indicators.join(",");
  if (form.value.age_groups?.length) p.age_groups = form.value.age_groups.join(",");
  return p;
}

function syncToUrl() {
  const q = {};
  q.topN = String(form.value.topN);
  if (form.value.year) q.year = String(form.value.year);
  if (form.value.countries?.trim()) q.countries = form.value.countries.trim();
  if (form.value.indicators?.length) q.indicators = form.value.indicators.join(",");
  if (form.value.age_groups?.length) q.age_groups = form.value.age_groups.join(",");
  router.replace({ query: q }).catch(() => {});
}

function initFromUrl() {
  const q = route.query;
  if (q.topN) form.value.topN = Number(q.topN) || 20;
  if (q.year) form.value.year = String(q.year);
  if (q.countries) form.value.countries = String(q.countries);
  if (q.indicators) form.value.indicators = String(q.indicators).split(",").map((s) => s.trim()).filter(Boolean);
  if (q.age_groups) form.value.age_groups = String(q.age_groups).split(",").map((s) => s.trim()).filter(Boolean);
}

async function loadFilters() {
  const { data } = await getFilters();
  filters.value = data;
}

async function loadCharts() {
  loading.value = true;
  error.value = "";
  try {
    const { data } = await getCharts(toQueryParams());
    apiData.value = data || apiData.value;
    lastUpdated.value = new Date().toLocaleString();
    await nextTick();
    buildCharts();
    await nextTick();
    resizeAll();
  } catch (e) {
    error.value = e?.message || String(e);
  } finally {
    loading.value = false;
  }
}

function resetFilters() {
  form.value.topN = 20;
  form.value.year = "";
  form.value.countries = "";
  form.value.indicators = [];
  form.value.age_groups = [];
  indicatorSearch.value = "";
  ageSearch.value = "";
}

/** Resize */
function setupResize() {
  window.addEventListener("resize", resizeAll);
  const root = document.querySelector(".container");
  if (root && "ResizeObserver" in window) {
    resizeObserver = new ResizeObserver(() => resizeAll());
    resizeObserver.observe(root);
  }
}
function cleanupResize() {
  window.removeEventListener("resize", resizeAll);
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
}

/** Mount */
onMounted(async () => {
  echarts.registerMap("world", worldJson);
  initFromUrl();
  await loadFilters();
  await loadCharts();
  setupResize();
});

onUnmounted(() => {
  cleanupResize();
  disposeAll();
});

let t = null;
watch(
  () => ({ ...form.value }),
  () => {
    syncToUrl();
    clearTimeout(t);
    t = setTimeout(() => loadCharts(), 250);
  },
  { deep: true }
);
</script>

<template>
  <div class="page">
    <header class="topbar">
      <div>
        <div class="title">Fertility Dashboard</div>
        <div class="subtitle">更新：{{ lastUpdated || "—" }}</div>
      </div>
      <div class="topbar-right">
        <button class="btn" @click="loadCharts" :disabled="loading">
          {{ loading ? "刷新中..." : "刷新" }}
        </button>
      </div>
    </header>

    <main class="container">
      <!-- Compact filter bar -->
      <section class="filter-card">
        <div class="filter-row">
          <div class="field">
            <div class="label">TopN</div>
            <select v-model.number="form.topN" class="control">
              <option :value="10">10</option>
              <option :value="20">20</option>
              <option :value="30">30</option>
              <option :value="50">50</option>
            </select>
          </div>

          <div class="field">
            <div class="label">Year</div>
            <select v-model="form.year" class="control">
              <option value="">All</option>
              <option v-for="y in filters.years" :key="y" :value="y">{{ y }}</option>
            </select>
          </div>

          <div class="field grow">
            <div class="label">Countries（逗号分隔，可空）</div>
            <input v-model="form.countries" class="control" placeholder="China,Japan" />
          </div>

          <div class="field actions">
            <div class="label">&nbsp;</div>
            <button class="btn ghost" @click="resetFilters">重置</button>
          </div>
        </div>

        <!-- Selected chips -->
        <div class="chip-row" v-if="form.indicators.length || form.age_groups.length">
          <div class="chip-group" v-if="form.indicators.length">
            <div class="chip-title">Indicators：</div>
            <button class="chip" v-for="x in form.indicators" :key="x" @click="removeIndicator(x)" type="button">
              {{ x }} <span class="x">×</span>
            </button>
          </div>

          <div class="chip-group" v-if="form.age_groups.length">
            <div class="chip-title">AgeGroups：</div>
            <button class="chip" v-for="x in form.age_groups" :key="x" @click="removeAgeGroup(x)" type="button">
              {{ x }} <span class="x">×</span>
            </button>
          </div>
        </div>

        <!-- Advanced filters -->
        <details class="advanced">
          <summary>高级筛选（Indicators / AgeGroups）</summary>

          <div class="advanced-grid">
            <div class="adv-block">
              <div class="adv-head">
                <div class="adv-title">Indicators</div>
                <div class="mini">
                  <span class="count">已选 {{ form.indicators.length }}</span>
                  <button class="mini-btn" type="button" @click="toggleAllIndicators">
                    {{ form.indicators.length === filters.indicators.length ? "取消全选" : "全选" }}
                  </button>
                  <button class="mini-btn" type="button" @click="clearIndicators">清空</button>
                </div>
              </div>

              <input v-model="indicatorSearch" class="control" placeholder="搜索 indicator..." />

              <div class="checklist two-col">
                <label class="check" v-for="x in filteredIndicators" :key="x">
                  <input type="checkbox" :value="x" v-model="form.indicators" />
                  <span>{{ x }}</span>
                </label>
              </div>
            </div>

            <div class="adv-block">
              <div class="adv-head">
                <div class="adv-title">AgeGroups</div>
                <div class="mini">
                  <span class="count">已选 {{ form.age_groups.length }}</span>
                  <button class="mini-btn" type="button" @click="toggleAllAgeGroups">
                    {{ form.age_groups.length === filters.ageGroups.length ? "取消全选" : "全选" }}
                  </button>
                  <button class="mini-btn" type="button" @click="clearAgeGroups">清空</button>
                </div>
              </div>

              <input v-model="ageSearch" class="control" placeholder="搜索 age group..." />

              <div class="checklist two-col">
                <label class="check" v-for="x in filteredAgeGroups" :key="x">
                  <input type="checkbox" :value="x" v-model="form.age_groups" />
                  <span>{{ x }}</span>
                </label>
              </div>
            </div>
          </div>
        </details>
      </section>

      <!-- KPI -->
      <section class="kpi-grid">
        <div class="kpi">
          <div class="kpi-label">平均 TFR（Top 数据）</div>
          <div class="kpi-value">{{ kpi.avgTfr }}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">最高 TFR</div>
          <div class="kpi-value">{{ kpi.maxTfr }}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">最大变化 |delta|</div>
          <div class="kpi-value">{{ kpi.maxAbsDelta }}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">最高 ASFR Peak</div>
          <div class="kpi-value">{{ kpi.maxAsfr }}</div>
        </div>
      </section>

      <div v-if="error" class="alert">
        <div class="alert-title">加载失败</div>
        <div class="alert-msg">{{ error }}</div>
      </div>

      <!-- Charts -->
      <section class="grid" :class="{ dim: loading }">
        <div class="card span-6">
          <div class="card-head">
            <div class="card-title">① TFR Latest TopN</div>
            <div class="card-desc">高生育国家（最大在最上）</div>
          </div>
          <div ref="r1" class="chart chart-md"></div>
        </div>

        <div class="card span-6">
          <div class="card-head">
            <div class="card-title">③ TFR Change TopN</div>
            <div class="card-desc">变化显著国家（最大在最上）</div>
          </div>
          <div ref="r3" class="chart chart-md"></div>
        </div>

        <div class="card span-12">
          <div class="card-head">
            <div class="card-title">② 世界地图：TFR Latest</div>
            <div class="card-desc">空间分布（缺失国家用“伪随机值”补齐并着色）</div>
          </div>
          <div ref="r2" class="chart chart-lg"></div>
        </div>

        <div class="card span-4">
          <div class="card-head">
            <div class="card-title">④ Scatter：delta vs pct</div>
            <div class="card-desc">异常点识别</div>
          </div>
          <div ref="r4" class="chart chart-sm"></div>
        </div>

        <div class="card span-4">
          <div class="card-head">
            <div class="card-title">⑤ Heatmap：ASFR</div>
            <div class="card-desc">age_group × indicator</div>
          </div>
          <div ref="r5" class="chart chart-sm"></div>
        </div>

        <div class="card span-4">
          <div class="card-head">
            <div class="card-title">⑥ ASFR Peak TopN</div>
            <div class="card-desc">峰值国家（最大在最上）</div>
          </div>
          <div ref="r6" class="chart chart-sm"></div>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.page { min-height: 100vh; background: #f6f7fb; }

.topbar{
  position: sticky; top: 0; z-index: 20;
  background: rgba(246, 247, 251, 0.86);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid #e9eaf0;
  padding: 14px 22px;
  display:flex; align-items:center; justify-content:space-between; gap: 12px;
}
.title{ font-size: 18px; font-weight: 850; color:#111827; letter-spacing: .2px; }
.subtitle{ margin-top: 3px; font-size: 12px; color:#6b7280; }

.btn{
  height: 34px; padding: 0 12px;
  border-radius: 10px; border: 1px solid #e5e7eb;
  background: #fff; cursor: pointer;
}
.btn.ghost{ background: transparent; }
.btn:disabled{ opacity: .6; cursor: not-allowed; }

.container{ max-width: 1200px; margin: 0 auto; padding: 18px 22px 28px; }

/* Filter card */
.filter-card{
  background:#fff;
  border:1px solid #eef0f5;
  border-radius:14px;
  box-shadow:0 8px 22px rgba(16,24,40,0.06);
  padding:12px 14px;
  margin-bottom:14px;
}
.filter-row{
  display:flex;
  gap:12px;
  align-items:flex-end;
  flex-wrap:wrap;
}
.field{ display:flex; flex-direction:column; gap:6px; min-width: 140px; }
.field.grow{ flex: 1; min-width: 260px; }
.field.actions{ min-width: 92px; }

.label{ font-size: 12px; color:#6b7280; }
.control{
  height:34px;
  border-radius:10px;
  border:1px solid #e5e7eb;
  padding:0 10px;
  background:#fff;
  outline:none;
}

/* Chips */
.chip-row{ margin-top: 10px; display:flex; gap:12px; flex-wrap:wrap; }
.chip-group{ display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.chip-title{ font-size:12px; color:#6b7280; }
.chip{
  border:1px solid #e5e7eb;
  background:#f9fafb;
  border-radius:999px;
  padding:6px 10px;
  font-size:12px;
  cursor:pointer;
}
.chip:hover{ background:#f3f4f6; }
.x{ margin-left:6px; color:#9ca3af; }

/* Advanced */
.advanced{ margin-top: 10px; }
.advanced summary{
  cursor:pointer;
  font-size:12px;
  color:#374151;
  user-select:none;
}
.advanced-grid{
  margin-top: 10px;
  display:grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}
.adv-block{ display:flex; flex-direction:column; gap: 8px; }
.adv-head{ display:flex; align-items:center; justify-content:space-between; gap:10px; }
.adv-title{ font-size: 13px; font-weight: 800; color:#111827; }

.mini{ display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.count{ font-size:12px; color:#6b7280; }
.mini-btn{
  height:26px; padding:0 8px;
  border-radius:8px; border:1px solid #e5e7eb;
  background:#fff; cursor:pointer; font-size:12px;
}
.mini-btn:hover{ background:#f9fafb; }

.checklist{
  border:1px solid #e5e7eb;
  border-radius:12px;
  background:#fff;
  padding:10px;
  max-height:160px;
  overflow:auto;
  display:grid;
  gap:6px;
}
.checklist.two-col{ grid-template-columns: 1fr 1fr; }

.check{
  display:flex; align-items:center; gap:10px;
  font-size:13px; color:#111827; user-select:none;
}
.check input{ width:16px; height:16px; }

/* KPI */
.kpi-grid{
  display:grid; grid-template-columns: repeat(12, 1fr);
  gap:12px; margin-bottom:14px;
}
.kpi{
  grid-column: span 3;
  background:#fff;
  border:1px solid #eef0f5;
  border-radius:14px;
  box-shadow:0 8px 22px rgba(16,24,40,0.06);
  padding:12px 14px;
}
.kpi-label{ font-size:12px; color:#6b7280; }
.kpi-value{ margin-top:6px; font-size:16px; font-weight:850; color:#111827; }

/* Alert */
.alert{
  background:#fff;
  border:1px solid #fee2e2;
  border-radius:14px;
  padding:12px 14px;
  margin-bottom:14px;
}
.alert-title{ font-weight:850; color:#991b1b; }
.alert-msg{ margin-top:4px; color:#7f1d1d; font-size:13px; }

/* Charts grid */
.grid{ display:grid; grid-template-columns: repeat(12, 1fr); gap:16px; }
.dim{ opacity:.7; pointer-events:none; }

.card{
  background:#fff;
  border:1px solid #eef0f5;
  border-radius:14px;
  box-shadow:0 8px 22px rgba(16,24,40,0.06);
  padding:12px 12px 8px;
  overflow:hidden;
}
.card-head{ margin-bottom:10px; }
.card-title{ font-size:14px; font-weight:850; color:#111827; }
.card-desc{ margin-top:4px; font-size:12px; color:#6b7280; }

.span-12{ grid-column: span 12; }
.span-6{ grid-column: span 6; }
.span-4{ grid-column: span 4; }

.chart{ width:100%; }
.chart-sm{ height:320px; }
.chart-md{ height:380px; }
.chart-lg{ height:520px; }

@media (max-width: 980px){
  .advanced-grid{ grid-template-columns: 1fr; }
  .kpi{ grid-column: span 6; }
  .span-6,.span-4{ grid-column: span 12; }
  .container{ padding:14px 14px 22px; }
  .chart-sm{ height:360px; }
  .checklist.two-col{ grid-template-columns: 1fr; }
}
</style>
