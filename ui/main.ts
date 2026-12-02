import { App } from "@modelcontextprotocol/ext-apps";
import { STATIONS } from "../src/stations.js";
import type {
  ContextScale,
  SessionSnapshot,
  StationEvent,
  StationId,
  StationMeta,
} from "../src/types.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const HUB_X = 300;
const HUB_Y = 270;
const ORBIT_RADIUS = 190;
const RING_RADIUS = 66;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const REDUCED_MOTION_QUERY = window.matchMedia("(prefers-reduced-motion: reduce)");

interface StationPosition {
  meta: StationMeta;
  x: number;
  y: number;
  labelX: number;
  labelY: number;
}

interface ActivePulse {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  color: string;
  station: StationId;
  startTime: number;
  duration: number;
  arrived: boolean;
}

interface ActiveRipple {
  x: number;
  y: number;
  color: string;
  startTime: number;
  duration: number;
  maxExtraRadius: number;
  strokeWidth: number;
}

interface DropdownOptionData {
  value: string;
  title: string;
  meta: string;
  isActive: boolean;
}

const TEXT = {
  title: "Session Map",
  recentCalls: "Recent Calls",
  autoActive: "Auto (Active)",
  autoTracking: (label: string) => `Tracking: ${label}`,
  live: "LIVE",
  idle: "IDLE",
  input: "Input",
  cache: "Cache",
  output: "Output",
  calls: "Calls",
  callsUnit: "calls",
  waitingSession: "Waiting for active session…",
  emptyFeed: "No tool calls yet. Start a task to see live session activity.",
  emptyFiltered: "No calls recorded for this station yet.",
  justNow: "just now",
  secAgo: (n: number) => `${n}s ago`,
  minAgo: (n: number) => `${n}m ago`,
  hrAgo: (n: number) => `${n}h ago`,
};

// Minimal crisp 20x20 stroke SVG paths
const STATION_ICON_PATHS: Record<StationId, string[]> = {
  you: [
    "M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
    "M3.5 17.5a6.5 6.5 0 0 1 13 0",
  ],
  model: [
    "M10 2.5 12 7.5 17.5 10 12 12.5 10 17.5 8 12.5 2.5 10 8 7.5Z",
  ],
  files: [
    "M5 2.5h6.5L15.5 6.5V17.5H5Z",
    "M11.5 2.5V6.5H15.5",
    "M7.5 11h5",
    "M7.5 14h3.5",
  ],
  shell: [
    "M3.5 5.5 8 10 3.5 14.5",
    "M10.5 14.5h6",
  ],
  network: [
    "M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Z",
    "M2.5 10h15",
    "M10 2.5a11 11 0 0 1 0 15",
    "M10 2.5a11 11 0 0 0 0 15",
  ],
  browser: [
    "M2.5 4.5h15v11h-15Z",
    "M2.5 8h15",
    "M5.5 6.25h.01",
    "M8 6.25h.01",
  ],
  agents: [
    "M10 4a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 10 4Z",
    "M4.5 13a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
    "M15.5 13a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
    "M8.5 8 5.5 13",
    "M11.5 8 14.5 13",
  ],
  skills: [
    "M11 2.5 4.5 11h5l-1 6.5L15.5 9h-5Z",
  ],
  memory: [
    "M4 6.5c0-1.6 2.7-3 6-3s6 1.4 6 3-2.7 3-6 3-6-1.4-6-3Z",
    "M4 6.5v7c0 1.6 2.7 3 6 3s6-1.4 6-3v-7",
    "M4 10c0 1.6 2.7 3 6 3s6-1.4 6-3",
  ],
  hooks: [
    "M12.5 4.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z",
    "M10 7v6a3 3 0 0 1-6 0v-1",
    "M10 13a3 3 0 0 0 6 0",
  ],
};

// State (Live-only, English-only)
let contextScale: ContextScale = "auto";
let selectedConversationId = "";
let selectedStationFilter: StationId | null = null;
let lastSeq = 0;
let currentSnapshot: SessionSnapshot | null = null;
let connectedToHost = false;

let inFlight = false;
let pendingPoll = false;
let pollGeneration = 0;
let pollTimer: number | null = null;

// Dropdown state
let dropdownOpen = false;
let dropdownCloseTimer: number | null = null;
let dropdownFocusedIdx = -1;
let dropdownOptions: DropdownOptionData[] = [];
let dropdownRenderedSig = "";

// Feed entrance tracking (prevents flicker/re-animation of already visible items)
let seenFeedContextKey = "";
const seenFeedEventKeys = new Set<string>();
let lastFeedRenderSig = "";

// SVG animation state
const stationPositions = new Map<StationId, StationPosition>();
const hotStationUntil = new Map<StationId, number>();
const activePulses: ActivePulse[] = [];
const activeRipples: ActiveRipple[] = [];
let rafId: number | null = null;

// DOM references
const elTitle = document.getElementById("ui-title")!;
const elSubtitle = document.getElementById("session-subtitle")!;
const elBrandDot = document.getElementById("brand-status-dot")!;
const elControlsToolbar = document.getElementById("controls-toolbar")!;

const elDropdown = document.getElementById("session-dropdown")!;
const elDropdownBtn = document.getElementById("session-dropdown-btn") as HTMLButtonElement;
const elDropdownDot = document.getElementById("session-dropdown-dot")!;
const elDropdownLabel = document.getElementById("session-dropdown-label")!;
const elDropdownMenu = document.getElementById("session-dropdown-menu")!;

const elFeedTitle = document.getElementById("ui-feed-title")!;
const elFeedCount = document.getElementById("feed-count")!;
const elFeedList = document.getElementById("feed-list")!;
const elBtnClearFilter = document.getElementById("btn-clear-filter") as HTMLButtonElement;
const elFilterChipDot = document.getElementById("filter-chip-dot")!;
const elFilterChipText = document.getElementById("filter-chip-text")!;

const elLayerSpokes = document.getElementById("layer-spokes")!;
const elLayerRoute = document.getElementById("layer-route")!;
const elLayerPulses = document.getElementById("layer-pulses")!;
const elLayerStations = document.getElementById("layer-stations")!;

const elHubAura = document.getElementById("hub-aura")!;
const elRingArc = document.getElementById("context-ring-arc") as unknown as SVGCircleElement;
const elRingBead = document.getElementById("context-ring-bead") as unknown as SVGCircleElement;
const elHubStatusDot = document.getElementById("hub-status-dot")!;
const elHubStatusLabel = document.getElementById("hub-status-label")!;
const elHubPercent = document.getElementById("hub-percent")!;
const elHubTokens = document.getElementById("hub-tokens")!;
const elHubModel = document.getElementById("hub-model")!;

const elLblInput = document.getElementById("lbl-stat-input")!;
const elLblCache = document.getElementById("lbl-stat-cache")!;
const elLblOutput = document.getElementById("lbl-stat-output")!;
const elLblCalls = document.getElementById("lbl-stat-calls")!;
const elValInput = document.getElementById("val-stat-input")!;
const elValCache = document.getElementById("val-stat-cache")!;
const elValOutput = document.getElementById("val-stat-output")!;
const elValCalls = document.getElementById("val-stat-calls")!;

const segGroups = Array.from(document.querySelectorAll<HTMLElement>(".sm-segmented"));
const scaleButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-scale]"));

// M3 Emphasized Decelerate cubic-bezier(0.05, 0.7, 0.1, 1.0) evaluator
function cubicBezierCoord(t: number, p1: number, p2: number): number {
  const u = 1 - t;
  return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t;
}

function easeEmphasizedDecelerate(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  // Binary search t for cubic-bezier x(t) with x1=0.05, x2=0.1
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 10; i += 1) {
    const mid = (lo + hi) * 0.5;
    if (cubicBezierCoord(mid, 0.05, 0.1) < x) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const t = (lo + hi) * 0.5;
  return cubicBezierCoord(t, 0.7, 1.0);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(79, 148, 255, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function createStationIconSvg(stationId: StationId, color: string, size = 18): SVGSVGElement {
  const svg = createSvgElement("svg", {
    width: size,
    height: size,
    viewBox: "0 0 20 20",
    fill: "none",
    "aria-hidden": "true",
  });
  for (const d of STATION_ICON_PATHS[stationId]) {
    svg.appendChild(
      createSvgElement("path", {
        d,
        stroke: color,
        "stroke-width": 1.9,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );
  }
  return svg;
}

function createCheckSvg(): SVGSVGElement {
  const svg = createSvgElement("svg", {
    class: "sm-dd-opt-check",
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    "aria-hidden": "true",
  });
  svg.appendChild(
    createSvgElement("path", {
      d: "M5 13l4 4L19 7",
      stroke: "currentColor",
      "stroke-width": 2.2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
  );
  return svg;
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(tokens);
}

function formatRelativeTime(tsMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 5) return TEXT.justNow;
  if (diffSec < 60) return TEXT.secAgo(diffSec);
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return TEXT.minAgo(diffMin);
  return TEXT.hrAgo(Math.floor(diffMin / 60));
}

function getStationLabel(id: StationId): string {
  const meta = STATIONS.find((s) => s.id === id);
  return meta ? meta.labelEn : id;
}

function getStationColor(id: StationId): string {
  return STATIONS.find((s) => s.id === id)?.color ?? "#4F94FF";
}

// Delegated Material You 3 pointer-origin ink ripple + Apple Liquid Glass specular tracking
function setupMdRipples(): void {
  document.addEventListener("pointermove", (e: PointerEvent) => {
    if (REDUCED_MOTION_QUERY.matches) return;
    const glass = (e.target as HTMLElement | null)?.closest<HTMLElement>(
      ".sm-dropdown-trigger, .sm-segmented, .sm-filter-chip, .sm-dropdown-menu",
    );
    if (!glass) return;
    const rect = glass.getBoundingClientRect();
    glass.style.setProperty("--lg-x", `${(e.clientX - rect.left).toFixed(1)}px`);
    glass.style.setProperty("--lg-y", `${(e.clientY - rect.top).toFixed(1)}px`);
  });

  document.addEventListener("pointerdown", (e: PointerEvent) => {
    if (REDUCED_MOTION_QUERY.matches) return;
    if (e.button !== 0) return;
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(".md-ripple-host");
    if (!target || (target as HTMLButtonElement).disabled) return;

    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 0.85;
    const x = e.clientX - rect.left - size / 2;
    const y = e.clientY - rect.top - size / 2;

    const ripple = document.createElement("span");
    ripple.className = "md-ripple";
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    target.appendChild(ripple);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.clearTimeout(fallbackTimer);
      ripple.remove();
    };
    const fallbackTimer = window.setTimeout(cleanup, 650);
    ripple.addEventListener("animationend", cleanup, { once: true });
    ripple.addEventListener("animationcancel", cleanup, { once: true });
  });
}

// Sliding active indicator pills inside .sm-segmented controls
function updateSegmentedIndicators(): void {
  for (const group of segGroups) {
    const indicator = group.querySelector<HTMLElement>(".sm-seg-indicator");
    const activeBtn = group.querySelector<HTMLElement>(".sm-seg-btn.is-active");
    if (!indicator || !activeBtn) continue;

    const left = activeBtn.offsetLeft;
    const width = activeBtn.offsetWidth;
    if (width > 0) {
      indicator.style.width = `${width}px`;
      indicator.style.transform = `translateX(${left}px)`;
    }
  }
}

function computeStationPositions(): void {
  for (const meta of STATIONS) {
    const rad = (meta.angleDeg * Math.PI) / 180;
    const x = HUB_X + ORBIT_RADIUS * Math.cos(rad);
    const y = HUB_Y + ORBIT_RADIUS * Math.sin(rad);

    const labelAbove = meta.angleDeg >= 225 && meta.angleDeg <= 315;
    const labelX = x;
    const labelY = labelAbove ? y - 36 : y + 42;

    stationPositions.set(meta.id, { meta, x, y, labelX, labelY });
  }
}

function initStaticMapSvg(): void {
  elRingArc.setAttribute("stroke-dasharray", String(RING_CIRCUMFERENCE));
  elRingArc.setAttribute("stroke-dashoffset", String(RING_CIRCUMFERENCE));

  elLayerSpokes.innerHTML = "";
  elLayerStations.innerHTML = "";

  for (const meta of STATIONS) {
    const pos = stationPositions.get(meta.id)!;

    const spoke = createSvgElement("line", {
      id: `spoke-${meta.id}`,
      class: "sm-spoke",
      x1: HUB_X,
      y1: HUB_Y,
      x2: pos.x.toFixed(1),
      y2: pos.y.toFixed(1),
    });
    elLayerSpokes.appendChild(spoke);

    const group = createSvgElement("g", {
      id: `station-${meta.id}`,
      class: "sm-station is-idle",
      role: "button",
      tabindex: "0",
      "aria-label": meta.labelEn,
      "data-station": meta.id,
    });

    // Inner body group for elastic spring bounce on hit
    const bodyGroup = createSvgElement("g", {
      class: "sm-station-body",
    });

    const halo = createSvgElement("circle", {
      class: "sm-station-halo",
      cx: pos.x.toFixed(1),
      cy: pos.y.toFixed(1),
      r: 32,
      stroke: meta.color,
    });
    bodyGroup.appendChild(halo);

    const circle = createSvgElement("circle", {
      class: "sm-station-circle",
      cx: pos.x.toFixed(1),
      cy: pos.y.toFixed(1),
      r: 25,
    });
    bodyGroup.appendChild(circle);

    const iconGroup = createSvgElement("g", {
      transform: `translate(${(pos.x - 10).toFixed(1)}, ${(pos.y - 10).toFixed(1)})`,
    });
    for (const d of STATION_ICON_PATHS[meta.id]) {
      iconGroup.appendChild(
        createSvgElement("path", {
          class: "sm-station-icon",
          d,
          stroke: meta.color,
        }),
      );
    }
    bodyGroup.appendChild(iconGroup);

    const badgeGroup = createSvgElement("g", {
      id: `badge-${meta.id}`,
      class: "is-hidden",
    });
    const bx = pos.x + 19;
    const by = pos.y - 19;
    badgeGroup.appendChild(
      createSvgElement("rect", {
        id: `badge-bg-${meta.id}`,
        class: "sm-station-badge-bg",
        x: (bx - 12).toFixed(1),
        y: (by - 9).toFixed(1),
        width: 24,
        height: 18,
        rx: 9,
        fill: meta.color,
      }),
    );
    const badgeText = createSvgElement("text", {
      id: `badge-text-${meta.id}`,
      class: "sm-station-badge-text",
      x: bx.toFixed(1),
      y: by.toFixed(1),
    });
    badgeText.textContent = "0";
    badgeGroup.appendChild(badgeText);
    bodyGroup.appendChild(badgeGroup);

    group.appendChild(bodyGroup);

    const label = createSvgElement("text", {
      id: `label-${meta.id}`,
      class: "sm-station-label",
      x: pos.labelX.toFixed(1),
      y: pos.labelY.toFixed(1),
    });
    label.textContent = getStationLabel(meta.id);
    group.appendChild(label);

    const toggleFilter = () => {
      selectedStationFilter = selectedStationFilter === meta.id ? null : meta.id;
      if (currentSnapshot) renderAll(currentSnapshot);
    };
    group.addEventListener("click", toggleFilter);
    group.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleFilter();
      }
    });

    elLayerStations.appendChild(group);
  }
}

function triggerStationHitBounce(stationId: StationId): void {
  if (REDUCED_MOTION_QUERY.matches) return;
  const el = document.getElementById(`station-${stationId}`);
  if (!el) return;
  el.classList.remove("is-hit");
  // Force reflow so rapid hits replay cleanly
  void el.getBoundingClientRect();
  el.classList.add("is-hit");
}

function enqueueEventPulses(events: StationEvent[]): void {
  if (events.length === 0) return;
  if (REDUCED_MOTION_QUERY.matches) {
    const now = performance.now();
    for (const ev of events.slice(-6)) {
      hotStationUntil.set(ev.station, now + 900);
    }
    refreshStationGlowStates(now);
    return;
  }

  const now = performance.now();
  const slice = events.slice(-6);

  slice.forEach((ev, idx) => {
    const pos = stationPositions.get(ev.station);
    if (!pos) return;
    const isToHub = ev.direction === "to_hub";
    activePulses.push({
      fromX: isToHub ? pos.x : HUB_X,
      fromY: isToHub ? pos.y : HUB_Y,
      toX: isToHub ? HUB_X : pos.x,
      toY: isToHub ? HUB_Y : pos.y,
      color: pos.meta.color,
      station: ev.station,
      startTime: now + idx * 140,
      duration: 660,
      arrived: false,
    });
  });

  ensureAnimationLoop();
}

function ensureAnimationLoop(): void {
  if (rafId !== null) return;
  const step = (now: number) => {
    renderPulsesFrame(now);
    const hasHot = Array.from(hotStationUntil.values()).some((until) => until > now);
    if (activePulses.length > 0 || activeRipples.length > 0 || hasHot) {
      rafId = requestAnimationFrame(step);
    } else {
      rafId = null;
      refreshStationGlowStates(now);
    }
  };
  rafId = requestAnimationFrame(step);
}

function refreshStationGlowStates(now: number): void {
  for (const meta of STATIONS) {
    const elStation = document.getElementById(`station-${meta.id}`);
    const elSpoke = document.getElementById(`spoke-${meta.id}`);
    if (!elStation || !elSpoke) continue;

    const hotUntil = hotStationUntil.get(meta.id) ?? 0;
    const isHot = hotUntil > now;
    const isLast = currentSnapshot?.lastActiveStation === meta.id;
    const isSelected = selectedStationFilter === meta.id;

    elStation.classList.toggle("is-active", isHot || isLast);
    elStation.classList.toggle("is-selected", isSelected);

    if (isHot) {
      elSpoke.classList.add("is-hot");
      elSpoke.setAttribute("stroke", meta.color);
    } else {
      elSpoke.classList.remove("is-hot");
      elSpoke.removeAttribute("stroke");
    }
  }
}

function renderPulsesFrame(now: number): void {
  elLayerPulses.innerHTML = "";

  // Update active comet pulses using M3 Emphasized Decelerate easing
  for (let i = activePulses.length - 1; i >= 0; i -= 1) {
    const p = activePulses[i]!;
    if (now < p.startTime) continue;

    const rawT = (now - p.startTime) / p.duration;
    if (rawT >= 1) {
      if (!p.arrived) {
        p.arrived = true;
        // Double concentric arrival ripple ring
        activeRipples.push({
          x: p.toX,
          y: p.toY,
          color: p.color,
          startTime: now,
          duration: 520,
          maxExtraRadius: 26,
          strokeWidth: 2.4,
        });
        activeRipples.push({
          x: p.toX,
          y: p.toY,
          color: "#4F94FF",
          startTime: now + 110,
          duration: 560,
          maxExtraRadius: 34,
          strokeWidth: 1.5,
        });
        hotStationUntil.set(p.station, now + 1150);
        triggerStationHitBounce(p.station);
      }
      activePulses.splice(i, 1);
      continue;
    }

    const t = easeEmphasizedDecelerate(rawT);
    const tailT = easeEmphasizedDecelerate(Math.max(0, rawT - 0.18));

    const cx = p.fromX + (p.toX - p.fromX) * t;
    const cy = p.fromY + (p.toY - p.fromY) * t;
    const tx = p.fromX + (p.toX - p.fromX) * tailT;
    const ty = p.fromY + (p.toY - p.fromY) * tailT;

    // Luminous comet ribbon
    elLayerPulses.appendChild(
      createSvgElement("line", {
        x1: tx.toFixed(1),
        y1: ty.toFixed(1),
        x2: cx.toFixed(1),
        y2: cy.toFixed(1),
        stroke: p.color,
        "stroke-width": 2.6,
        "stroke-linecap": "round",
        opacity: (0.62 * (1 - rawT * 0.25)).toFixed(2),
      }),
    );

    // 3-dot trailing comet beads
    const trailOffsets = [
      { dt: 0.05, r: 3.4, op: 0.72 },
      { dt: 0.10, r: 2.6, op: 0.48 },
      { dt: 0.15, r: 1.9, op: 0.28 },
    ];
    for (const dot of trailOffsets) {
      if (rawT > dot.dt) {
        const dtEased = easeEmphasizedDecelerate(rawT - dot.dt);
        const dx = p.fromX + (p.toX - p.fromX) * dtEased;
        const dy = p.fromY + (p.toY - p.fromY) * dtEased;
        elLayerPulses.appendChild(
          createSvgElement("circle", {
            cx: dx.toFixed(1),
            cy: dy.toFixed(1),
            r: dot.r,
            fill: p.color,
            opacity: dot.op,
          }),
        );
      }
    }

    // Soft outer halo
    elLayerPulses.appendChild(
      createSvgElement("circle", {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: 10,
        fill: p.color,
        opacity: 0.28,
      }),
    );

    // Bright core particle head
    elLayerPulses.appendChild(
      createSvgElement("circle", {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: 4.8,
        fill: "#EEF5FF",
        stroke: p.color,
        "stroke-width": 2,
        filter: "url(#pulse-glow)",
      }),
    );

    hotStationUntil.set(p.station, Math.max(hotStationUntil.get(p.station) ?? 0, now + 220));
  }

  // Update concentric arrival ripples
  for (let i = activeRipples.length - 1; i >= 0; i -= 1) {
    const r = activeRipples[i]!;
    if (now < r.startTime) continue;
    const rawT = (now - r.startTime) / r.duration;
    if (rawT >= 1) {
      activeRipples.splice(i, 1);
      continue;
    }
    const eased = easeEmphasizedDecelerate(rawT);
    const radius = 25 + eased * r.maxExtraRadius;
    const opacity = (1 - rawT) * 0.72;
    elLayerPulses.appendChild(
      createSvgElement("circle", {
        cx: r.x.toFixed(1),
        cy: r.y.toFixed(1),
        r: radius.toFixed(1),
        fill: "none",
        stroke: r.color,
        "stroke-width": r.strokeWidth,
        opacity: opacity.toFixed(2),
      }),
    );
  }

  refreshStationGlowStates(now);
}

let lastRenderedRouteKey = "";
const ROUTE_FLOW_PERIOD_MS = 1200;

function renderRouteTrail(route: StationId[]): void {
  const routeKey = route.join(",");
  if (routeKey === lastRenderedRouteKey) return;
  lastRenderedRouteKey = routeKey;

  if (route.length < 2) {
    elLayerRoute.innerHTML = "";
    return;
  }

  // Reuse existing <path> nodes by segment key so CSS dash-flow never resets on updates
  const existing = new Map<string, SVGPathElement>();
  for (const child of Array.from(elLayerRoute.children)) {
    if (child instanceof SVGPathElement && child.dataset.segKey) {
      existing.set(child.dataset.segKey, child);
    }
  }

  const segments = route.length - 1;
  const occurrenceCounts = new Map<string, number>();
  const keptKeys = new Set<string>();
  const phaseDelay = `-${(performance.now() % ROUTE_FLOW_PERIOD_MS).toFixed(1)}ms`;

  for (let i = 0; i < segments; i += 1) {
    const fromId = route[i]!;
    const toId = route[i + 1]!;
    const fromPos = stationPositions.get(fromId);
    const toPos = stationPositions.get(toId);
    if (!fromPos || !toPos) continue;

    const baseKey = `${fromId}->${toId}`;
    const occ = occurrenceCounts.get(baseKey) ?? 0;
    occurrenceCounts.set(baseKey, occ + 1);
    const segKey = `${baseKey}#${occ}`;
    keptKeys.add(segKey);

    const progress = (i + 1) / segments;
    const opacity = (0.16 + progress * 0.44).toFixed(2);

    const reused = existing.get(segKey);
    if (reused) {
      reused.setAttribute("opacity", opacity);
      continue;
    }

    const midX = (fromPos.x + toPos.x) * 0.5;
    const midY = (fromPos.y + toPos.y) * 0.5;
    const ctrlX = midX * 0.55 + HUB_X * 0.45;
    const ctrlY = midY * 0.55 + HUB_Y * 0.45;

    const pathEl = createSvgElement("path", {
      class: "sm-route-arc",
      d: `M ${fromPos.x.toFixed(1)} ${fromPos.y.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${toPos.x.toFixed(1)} ${toPos.y.toFixed(1)}`,
      stroke: toPos.meta.color,
      opacity,
    });
    pathEl.dataset.segKey = segKey;
    pathEl.style.animationDelay = phaseDelay;
    elLayerRoute.appendChild(pathEl);
  }

  for (const [key, node] of existing.entries()) {
    if (!keptKeys.has(key)) {
      node.remove();
    }
  }
}

/* ============================================================================
 * Custom Material You 3 Session Dropdown Menu
 * ============================================================================ */

function buildDropdownOptions(snapshot: SessionSnapshot): DropdownOptionData[] {
  const list: DropdownOptionData[] = [];

  const autoSub =
    snapshot.sessions.length > 0
      ? TEXT.autoTracking(snapshot.sessions[0]!.label)
      : TEXT.waitingSession;
  list.push({
    value: "",
    title: TEXT.autoActive,
    meta: autoSub,
    isActive: snapshot.sessions.some((s) => s.isActive),
  });

  for (const s of snapshot.sessions) {
    const pctPart =
      typeof s.contextPercent === "number" ? ` · ${Math.round(s.contextPercent)}%` : "";
    list.push({
      value: s.conversationId,
      title: s.label,
      meta: `${s.modelDisplay} · ${s.totalEvents} ${TEXT.callsUnit}${pctPart}`,
      isActive: s.isActive,
    });
  }

  return list;
}

function clampDropdownHorizontalPosition(): void {
  elDropdownMenu.style.left = "0px";
  elDropdownMenu.style.right = "auto";
  elDropdownMenu.style.transformOrigin = "top left";

  // Use unscaled offsetWidth so pre-open scale(0.96) does not skew clamping
  const triggerRect = elDropdownBtn.getBoundingClientRect();
  const menuWidth = elDropdownMenu.offsetWidth;
  const projectedRight = triggerRect.left + menuWidth;
  const margin = 16;
  const vw = window.innerWidth;

  if (projectedRight > vw - margin) {
    const overflow = projectedRight - (vw - margin);
    const minLeft = margin - triggerRect.left;
    const clampedLeft = Math.max(minLeft, -overflow);
    elDropdownMenu.style.left = `${Math.round(clampedLeft)}px`;
    elDropdownMenu.style.transformOrigin = clampedLeft < -40 ? "top right" : "top center";
  }
}

function renderDropdownTrigger(snapshot: SessionSnapshot): void {
  elDropdownBtn.disabled = false;
  if (!selectedConversationId) {
    elDropdownLabel.textContent = TEXT.autoActive;
    elDropdownDot.classList.toggle("is-active", snapshot.isActive);
  } else {
    const match = snapshot.sessions.find((s) => s.conversationId === selectedConversationId);
    elDropdownLabel.textContent = match ? match.label : snapshot.sessionLabel;
    elDropdownDot.classList.toggle("is-active", match ? match.isActive : snapshot.isActive);
  }
}

function renderDropdownMenuItems(force = false): void {
  const activeValue = selectedConversationId;
  const sig = dropdownOptions
    .map((o) => `${o.value}|${o.title}|${o.meta}|${o.isActive ? 1 : 0}|${o.value === activeValue ? 1 : 0}`)
    .join("\n");

  if (!force && sig === dropdownRenderedSig) return;
  dropdownRenderedSig = sig;

  elDropdownMenu.innerHTML = "";
  dropdownOptions.forEach((opt, idx) => {
    const isSelected = opt.value === activeValue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sm-dd-option md-ripple-host${isSelected ? " is-selected" : ""}`;
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", String(isSelected));
    btn.dataset.value = opt.value;
    btn.dataset.idx = String(idx);

    const dot = document.createElement("span");
    dot.className = `sm-dd-opt-dot${opt.isActive ? " is-active" : ""}`;
    dot.setAttribute("aria-hidden", "true");

    const body = document.createElement("span");
    body.className = "sm-dd-opt-body";

    const title = document.createElement("span");
    title.className = "sm-dd-opt-title";
    title.textContent = opt.title;

    const meta = document.createElement("span");
    meta.className = "sm-dd-opt-meta";
    meta.textContent = opt.meta;

    body.appendChild(title);
    body.appendChild(meta);

    btn.appendChild(dot);
    btn.appendChild(body);
    btn.appendChild(createCheckSvg());

    btn.addEventListener("click", () => {
      selectDropdownOption(opt.value);
    });

    btn.addEventListener("mouseenter", () => {
      setDropdownFocusIndex(idx, false);
    });

    elDropdownMenu.appendChild(btn);
  });
}

function updateDropdownLiveInPlace(): void {
  const buttons = Array.from(elDropdownMenu.querySelectorAll<HTMLButtonElement>(".sm-dd-option"));
  if (buttons.length !== dropdownOptions.length) return;
  for (let i = 0; i < dropdownOptions.length; i += 1) {
    const opt = dropdownOptions[i]!;
    const btn = buttons[i]!;
    if (btn.dataset.value !== opt.value) return;
    const dot = btn.querySelector(".sm-dd-opt-dot");
    const meta = btn.querySelector(".sm-dd-opt-meta");
    if (dot) dot.classList.toggle("is-active", opt.isActive);
    if (meta && meta.textContent !== opt.meta) meta.textContent = opt.meta;
  }
}

function setDropdownFocusIndex(idx: number, scrollIntoView = true): void {
  const items = Array.from(elDropdownMenu.querySelectorAll<HTMLButtonElement>(".sm-dd-option"));
  if (items.length === 0) return;
  const clamped = Math.max(0, Math.min(items.length - 1, idx));
  dropdownFocusedIdx = clamped;
  items.forEach((el, i) => {
    el.classList.toggle("is-focused", i === clamped);
  });
  const focusedEl = items[clamped]!;
  if (scrollIntoView) {
    focusedEl.scrollIntoView({ block: "nearest" });
  }
}

function openDropdown(): void {
  if (dropdownOpen || elDropdownBtn.disabled) return;
  if (dropdownCloseTimer !== null) {
    window.clearTimeout(dropdownCloseTimer);
    dropdownCloseTimer = null;
  }

  dropdownOpen = true;
  renderDropdownMenuItems(true);
  elDropdownMenu.hidden = false;
  elDropdownBtn.setAttribute("aria-expanded", "true");

  clampDropdownHorizontalPosition();

  // Trigger smooth M3 emphasized reveal on next frame
  requestAnimationFrame(() => {
    elDropdownMenu.classList.add("is-open");
  });

  const selectedIdx = Math.max(
    0,
    dropdownOptions.findIndex((o) => o.value === selectedConversationId),
  );
  setDropdownFocusIndex(selectedIdx, true);
}

function closeDropdown(restoreFocus = false): void {
  if (!dropdownOpen) return;
  dropdownOpen = false;
  dropdownFocusedIdx = -1;
  elDropdownBtn.setAttribute("aria-expanded", "false");
  elDropdownMenu.classList.remove("is-open");

  if (dropdownCloseTimer !== null) {
    window.clearTimeout(dropdownCloseTimer);
  }
  dropdownCloseTimer = window.setTimeout(() => {
    if (!dropdownOpen) {
      elDropdownMenu.hidden = true;
    }
    dropdownCloseTimer = null;
  }, 160);

  if (restoreFocus) {
    elDropdownBtn.focus();
  }
}

function selectDropdownOption(value: string): void {
  closeDropdown(true);
  if (selectedConversationId === value) return;
  pollGeneration += 1;
  selectedConversationId = value;
  lastSeq = 0;
  selectedStationFilter = null;
  if (currentSnapshot) {
    renderDropdownTrigger(currentSnapshot);
  }
  void pollOnce();
}

function renderSessionPicker(snapshot: SessionSnapshot): void {
  dropdownOptions = buildDropdownOptions(snapshot);
  renderDropdownTrigger(snapshot);

  // Crucial UX: while dropdown is open, NEVER close it or rebuild/wipe hover & scroll state!
  if (dropdownOpen) {
    updateDropdownLiveInPlace();
  } else {
    renderDropdownMenuItems(false);
  }
}

/* ============================================================================
 * Recent Calls Feed (Zero side borders, M3 leading tonal icon badge, smooth new-item entrance)
 * ============================================================================ */

function renderFeed(snapshot: SessionSnapshot): void {
  const filtered = selectedStationFilter
    ? snapshot.recentEvents.filter((ev) => ev.station === selectedStationFilter)
    : snapshot.recentEvents;

  elFeedCount.textContent = String(filtered.length);

  if (selectedStationFilter) {
    const filterColor = getStationColor(selectedStationFilter);
    elBtnClearFilter.classList.remove("is-hidden");
    elFilterChipText.textContent = getStationLabel(selectedStationFilter);
    elFilterChipDot.style.background = filterColor;
  } else {
    elBtnClearFilter.classList.add("is-hidden");
  }

  const contextKey = `${snapshot.sessionId}:${selectedStationFilter ?? "all"}`;
  const isContextReset = contextKey !== seenFeedContextKey;
  if (isContextReset) {
    seenFeedContextKey = contextKey;
    seenFeedEventKeys.clear();
    lastFeedRenderSig = "";
  }

  const visible = filtered.slice(0, 40);
  const feedSig =
    `${contextKey}|` +
    visible.map((ev) => `${ev.seq}:${ev.station}:${ev.tokensDelta}`).join(",");

  // If list hasn't changed, update relative timestamps in-place without rebuilding DOM (zero flicker!)
  if (feedSig === lastFeedRenderSig && visible.length > 0) {
    const timeNodes = elFeedList.querySelectorAll<HTMLElement>(".sm-feed-time");
    visible.forEach((ev, idx) => {
      const node = timeNodes[idx];
      if (node) {
        const nextText = formatRelativeTime(ev.timestampMs);
        if (node.textContent !== nextText) node.textContent = nextText;
      }
    });
    return;
  }
  lastFeedRenderSig = feedSig;

  elFeedList.innerHTML = "";
  if (visible.length === 0) {
    const empty = document.createElement("div");
    empty.className = "sm-feed-empty";
    empty.textContent = selectedStationFilter ? TEXT.emptyFiltered : TEXT.emptyFeed;
    elFeedList.appendChild(empty);
    return;
  }

  for (const ev of visible) {
    const eventKey = `${snapshot.sessionId}:${ev.seq}`;
    const isFresh = !isContextReset && !seenFeedEventKeys.has(eventKey);
    seenFeedEventKeys.add(eventKey);

    const color = getStationColor(ev.station);
    const item = document.createElement("article");
    item.className = `sm-feed-item md-ripple-host${isFresh ? " is-entering" : ""}`;
    item.setAttribute("role", "listitem");

    // Leading 36x36 rounded tonal icon badge (replaces border-left per /besit!)
    const leading = document.createElement("div");
    leading.className = "sm-feed-leading";
    leading.style.background = hexToRgba(color, 0.16);
    leading.appendChild(createStationIconSvg(ev.station, color, 18));

    const main = document.createElement("div");
    main.className = "sm-feed-main";

    const top = document.createElement("div");
    top.className = "sm-feed-top";

    const tool = document.createElement("span");
    tool.className = "sm-feed-tool";
    tool.textContent = ev.toolName;

    const stationBadge = document.createElement("span");
    stationBadge.className = "sm-feed-station";
    stationBadge.textContent = getStationLabel(ev.station);
    stationBadge.style.color = color;

    top.appendChild(tool);
    top.appendChild(stationBadge);

    const target = document.createElement("div");
    target.className = "sm-feed-target";
    target.textContent = ev.target || "—";
    target.title = ev.target || "";

    main.appendChild(top);
    main.appendChild(target);

    const meta = document.createElement("div");
    meta.className = "sm-feed-meta";

    if (ev.tokensDelta > 0) {
      const tok = document.createElement("span");
      tok.className = "sm-feed-tokens";
      tok.textContent = `+${formatCompactTokens(ev.tokensDelta)}`;
      meta.appendChild(tok);
    }

    const time = document.createElement("span");
    time.className = "sm-feed-time";
    time.textContent = formatRelativeTime(ev.timestampMs);
    meta.appendChild(time);

    item.appendChild(leading);
    item.appendChild(main);
    item.appendChild(meta);
    elFeedList.appendChild(item);
  }

  // Keep seenFeedEventKeys bounded on long-running sessions
  while (seenFeedEventKeys.size > 100) {
    const oldest = seenFeedEventKeys.values().next().value;
    if (oldest === undefined) break;
    seenFeedEventKeys.delete(oldest);
  }
}

/* ============================================================================
 * Main Render Loop
 * ============================================================================ */

function renderAll(snapshot: SessionSnapshot): void {
  elTitle.textContent = TEXT.title;
  elFeedTitle.textContent = TEXT.recentCalls;
  elLblInput.textContent = TEXT.input;
  elLblCache.textContent = TEXT.cache;
  elLblOutput.textContent = TEXT.output;
  elLblCalls.textContent = TEXT.calls;

  elSubtitle.textContent = snapshot.sessionLabel || TEXT.waitingSession;

  // Status indicator (LIVE / IDLE) + breathing sapphire blue aura
  const isLive = snapshot.isActive;
  elBrandDot.classList.toggle("is-live", isLive);
  elBrandDot.classList.remove("is-demo");
  elHubStatusDot.classList.toggle("is-live", isLive);
  elHubStatusDot.classList.remove("is-demo");
  elHubAura.classList.toggle("is-breathing", isLive);
  elHubStatusLabel.textContent = isLive ? TEXT.live : TEXT.idle;

  // Context saturation ring + glowing orbiting endpoint bead
  const safePct = Number.isFinite(snapshot.contextPercent) ? snapshot.contextPercent : 0;
  const pct = Math.max(0, Math.min(100, safePct));
  const offset = RING_CIRCUMFERENCE * (1 - pct / 100);
  elRingArc.setAttribute("stroke-dashoffset", offset.toFixed(2));

  const ringColor = pct >= 90 ? "#FF5449" : pct >= 70 ? "#FFBE3B" : "#4F94FF";
  elRingArc.setAttribute("stroke", ringColor);

  if (pct > 0.4) {
    const angleRad = ((-90 + (pct / 100) * 360) * Math.PI) / 180;
    const beadX = HUB_X + RING_RADIUS * Math.cos(angleRad);
    const beadY = HUB_Y + RING_RADIUS * Math.sin(angleRad);
    elRingBead.setAttribute("cx", beadX.toFixed(2));
    elRingBead.setAttribute("cy", beadY.toFixed(2));
    elRingBead.setAttribute("fill", pct >= 90 ? "#FF8A80" : pct >= 70 ? "#FFE082" : "#A8C8FF");
    elRingBead.classList.remove("is-hidden");
  } else {
    elRingBead.classList.add("is-hidden");
  }

  elHubPercent.textContent = `${Math.round(pct)}%`;
  elHubTokens.textContent = `${formatCompactTokens(snapshot.contextTokens)} / ${formatCompactTokens(snapshot.contextLimit)}`;
  const modelDisplay = snapshot.modelDisplay || TEXT.waitingSession;
  const compactModel =
    modelDisplay.length > 20
      ? modelDisplay.replace(/^Gemini\s+/i, "G").replace(/^Claude\s+/i, "C ").replace(/\(Medium\)$/, "(Med)")
      : modelDisplay;
  elHubModel.textContent = compactModel.length > 20 ? `${compactModel.slice(0, 19)}…` : compactModel;

  // Update 10 station nodes
  let totalCalls = 0;
  for (const meta of STATIONS) {
    const count = snapshot.stationCounts[meta.id] ?? 0;
    totalCalls += count;

    const elStation = document.getElementById(`station-${meta.id}`);
    const elLabel = document.getElementById(`label-${meta.id}`);
    const elBadge = document.getElementById(`badge-${meta.id}`);
    const elBadgeBg = document.getElementById(`badge-bg-${meta.id}`);
    const elBadgeText = document.getElementById(`badge-text-${meta.id}`);
    const elCircle = elStation?.querySelector(".sm-station-circle");

    if (elLabel) {
      elLabel.textContent = getStationLabel(meta.id);
    }
    if (elStation) {
      elStation.classList.toggle("is-idle", count === 0);
      elStation.setAttribute("aria-label", `${getStationLabel(meta.id)}: ${count}`);
    }
    if (elCircle) {
      if (count > 0 || selectedStationFilter === meta.id) {
        elCircle.setAttribute("stroke", meta.color);
      } else {
        elCircle.removeAttribute("stroke");
      }
    }
    if (elBadge && elBadgeText && elBadgeBg) {
      if (count > 0) {
        elBadge.classList.remove("is-hidden");
        const countStr = count > 99 ? "99+" : String(count);
        elBadgeText.textContent = countStr;
        const width = countStr.length >= 3 ? 28 : 22;
        const pos = stationPositions.get(meta.id)!;
        const bx = pos.x + 19;
        elBadgeBg.setAttribute("width", String(width));
        elBadgeBg.setAttribute("x", (bx - width / 2).toFixed(1));
      } else {
        elBadge.classList.add("is-hidden");
      }
    }
  }

  // Stats footer
  elValInput.textContent = formatCompactTokens(snapshot.totalInputTokens);
  elValCache.textContent = formatCompactTokens(snapshot.totalCacheTokens);
  elValOutput.textContent = formatCompactTokens(snapshot.totalOutputTokens);
  elValCalls.textContent = String(totalCalls);

  renderRouteTrail(snapshot.recentRoute);
  renderSessionPicker(snapshot);
  renderFeed(snapshot);
  refreshStationGlowStates(performance.now());
  syncControlStates();
}

function syncControlStates(): void {
  for (const btn of scaleButtons) {
    btn.classList.toggle("is-active", btn.dataset.scale === contextScale);
  }
  requestAnimationFrame(updateSegmentedIndicators);
}

function applySnapshot(snapshot: SessionSnapshot, allowInitialPulse = false): void {
  const switchedSession = currentSnapshot !== null && currentSnapshot.sessionId !== snapshot.sessionId;
  currentSnapshot = snapshot;

  if (switchedSession) {
    lastSeq = snapshot.latestSeq;
  } else if (snapshot.newEvents && snapshot.newEvents.length > 0) {
    enqueueEventPulses(snapshot.newEvents);
    lastSeq = Math.max(lastSeq, snapshot.latestSeq);
  } else if (allowInitialPulse && snapshot.recentEvents.length > 0) {
    enqueueEventPulses([snapshot.recentEvents[0]!]);
    lastSeq = snapshot.latestSeq;
  } else {
    lastSeq = snapshot.latestSeq;
  }

  renderAll(snapshot);
}

/* ============================================================================
 * MCP App Client & Polling
 * ============================================================================ */

const app = new App({ name: "Session Map", version: "1.0.0" }, {});

function applyHostTypographyOnly(ctx: ReturnType<App["getHostContext"]>): void {
  // Enforce Material You 3 Dark Blue surface/accent palette; only inherit host font-sans if provided
  const fontSans = ctx?.styles?.variables?.["--font-sans"];
  if (typeof fontSans === "string" && fontSans.trim()) {
    document.documentElement.style.setProperty("--font-sans", fontSans);
    requestAnimationFrame(updateSegmentedIndicators);
  }
}

// Register ALL MCP App handlers BEFORE connect()
app.ontoolinput = ({ arguments: args }) => {
  if (!args || typeof args !== "object") return;
  pollGeneration += 1;
  const typed = args as Record<string, unknown>;
  if (typeof typed.conversationId === "string") {
    selectedConversationId = typed.conversationId;
  }
  syncControlStates();
};

app.ontoolresult = (result) => {
  const structured = result?.structuredContent as unknown as SessionSnapshot | undefined;
  if (structured && typeof structured === "object" && "stationCounts" in structured) {
    pollGeneration += 1;
    lastSeq = structured.latestSeq;
    applySnapshot(structured, true);
  }
};

app.onhostcontextchanged = (ctx) => {
  applyHostTypographyOnly(ctx);
};

async function pollOnce(): Promise<void> {
  if (document.hidden || !connectedToHost) return;
  if (inFlight) {
    pendingPoll = true;
    return;
  }

  const gen = pollGeneration;
  inFlight = true;
  try {
    const args: Record<string, unknown> = {
      contextScale,
      sinceSeq: lastSeq,
    };
    if (selectedConversationId) {
      args.conversationId = selectedConversationId;
    }

    const res = await app.callServerTool({
      name: "get_session_snapshot",
      arguments: args,
    });

    if (gen !== pollGeneration) return;

    const structured = res?.structuredContent as unknown as SessionSnapshot | undefined;
    if (structured && typeof structured === "object" && "stationCounts" in structured) {
      applySnapshot(structured);
    }
  } catch {
    // Transient polling error or aborted call on teardown; safely ignored
  } finally {
    inFlight = false;
    if (pendingPoll) {
      pendingPoll = false;
      void pollOnce();
    }
  }
}

function schedulePolling(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  if (document.hidden || !connectedToHost) return;
  pollTimer = window.setInterval(() => {
    void pollOnce();
  }, 650);
}

function wireControls(): void {
  // Custom M3 Dropdown trigger & keyboard support
  elDropdownBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (dropdownOpen) {
      closeDropdown(false);
    } else {
      openDropdown();
    }
  });

  const handleDropdownKeydown = (e: KeyboardEvent) => {
    if (!dropdownOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openDropdown();
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      closeDropdown(true);
    } else if (e.key === "Tab") {
      closeDropdown(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setDropdownFocusIndex(dropdownFocusedIdx + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setDropdownFocusIndex(dropdownFocusedIdx - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      setDropdownFocusIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setDropdownFocusIndex(dropdownOptions.length - 1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const opt = dropdownOptions[dropdownFocusedIdx];
      if (opt) {
        selectDropdownOption(opt.value);
      }
    }
  };

  elDropdownBtn.addEventListener("keydown", handleDropdownKeydown);
  elDropdownMenu.addEventListener("keydown", handleDropdownKeydown);

  document.addEventListener("pointerdown", (e: PointerEvent) => {
    if (!dropdownOpen) return;
    const target = e.target as Node | null;
    if (target && !elDropdown.contains(target)) {
      closeDropdown(false);
    }
  });

  window.addEventListener("resize", () => {
    updateSegmentedIndicators();
    if (dropdownOpen) {
      clampDropdownHorizontalPosition();
    }
  });

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => {
      updateSegmentedIndicators();
    });
    ro.observe(elControlsToolbar);
    for (const group of segGroups) {
      ro.observe(group);
    }
  }

  for (const btn of scaleButtons) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.scale;
      if (next !== "auto" && next !== "200k" && next !== "1m") return;
      pollGeneration += 1;
      contextScale = next;
      syncControlStates();
      void pollOnce();
    });
  }

  elBtnClearFilter.addEventListener("click", () => {
    selectedStationFilter = null;
    if (currentSnapshot) renderAll(currentSnapshot);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    } else {
      schedulePolling();
      void pollOnce();
    }
  });
}

async function bootstrap(): Promise<void> {
  computeStationPositions();
  initStaticMapSvg();
  setupMdRipples();
  wireControls();
  syncControlStates();

  if (window.parent === window) {
    elSubtitle.textContent = TEXT.waitingSession;
    return;
  }

  try {
    await Promise.race([
      app.connect(),
      new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error("Host handshake timeout")), 2500),
      ),
    ]);
    connectedToHost = true;
    applyHostTypographyOnly(app.getHostContext());

    if (!currentSnapshot) {
      await pollOnce();
    }
    schedulePolling();
  } catch {
    elSubtitle.textContent = TEXT.waitingSession;
  }
}

void bootstrap();
