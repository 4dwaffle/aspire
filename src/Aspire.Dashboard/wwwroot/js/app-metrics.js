// Lightweight native SVG stacked-area & exemplar chart for Aspire Dashboard metrics.
// Replaces the 1.13 MB (~314 KB Brotli) Plotly bundle while preserving the exact
// initializeChart / updateChart JS interop contract used by PlotlyChart.razor.cs.

const SVG_NS = 'http://www.w3.org/2000/svg';

// Categorical series palette, validated for color-vision deficiency separation on adjacent
// series in both modes. The dark column is the same hues stepped for a dark surface rather
// than an automatic inversion. Order matters: it's what keeps adjacent series distinguishable.
const lightSeriesColors = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
const darkSeriesColors = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'];

const chartStates = new WeakMap();

export function initializeChart(id, traces, exemplarTrace, rangeStartTime, rangeEndTime, serverLocale, chartInterop) {
    const container = document.getElementById(id);
    if (!container) {
        console.log(`Couldn't find container '${id}' when initializing chart.`);
        return;
    }

    const previous = chartStates.get(container);
    if (previous) {
        previous.dispose();
    }

    const state = createChartInstance(container, traces, exemplarTrace, rangeStartTime, rangeEndTime, serverLocale, chartInterop);
    chartStates.set(container, state);
    state.render();
}

export function updateChart(id, traces, exemplarTrace, rangeStartTime, rangeEndTime) {
    const container = document.getElementById(id);
    if (!container) {
        console.log(`Couldn't find container '${id}' when updating chart.`);
        return;
    }

    const state = chartStates.get(container);
    if (!state) {
        console.log(`Couldn't find chart state inside container '${id}' when updating chart. Chart may not have been successfully initialized.`);
        return;
    }

    state.update(traces, exemplarTrace, rangeStartTime, rangeEndTime);
}

// ---------------------------------------------------------------------------------------------------------------------
// Pure chart math & formatting helpers (exported for unit testing)
// ---------------------------------------------------------------------------------------------------------------------

export function decodeHtmlEntities(text) {
    if (!text) {
        return '';
    }
    return String(text)
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&#x27;/g, "'")
        .replace(/&amp;/g, '&');
}

// Parses the server-formatted tooltip string (which only uses <b>...</b> and <br /> tags on
// HTML-encoded values) into safe structured lines without assigning raw HTML to innerHTML.
export function parseTooltipLines(html) {
    if (!html) {
        return [];
    }
    const rawLines = String(html).split(/<br\s*\/?>/i);
    const lines = [];
    for (const rawLine of rawLines) {
        const trimmed = rawLine.trim();
        if (!trimmed) {
            continue;
        }
        const segments = [];
        const boldRegex = /<b>([\s\S]*?)<\/b>/gi;
        let lastIndex = 0;
        let match;
        while ((match = boldRegex.exec(trimmed)) !== null) {
            if (match.index > lastIndex) {
                segments.push({ text: decodeHtmlEntities(trimmed.slice(lastIndex, match.index)), bold: false });
            }
            segments.push({ text: decodeHtmlEntities(match[1]), bold: true });
            lastIndex = boldRegex.lastIndex;
        }
        if (lastIndex < trimmed.length) {
            segments.push({ text: decodeHtmlEntities(trimmed.slice(lastIndex)), bold: false });
        }
        lines.push(segments);
    }
    return lines;
}

export function parseTimestampMs(value) {
    if (value instanceof Date) {
        return value.getTime();
    }
    if (typeof value === 'number') {
        return value;
    }
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : NaN;
}

// Builds cumulative stacked y-coordinates matching Plotly's `stackgroup: "one"`.
// Null/NaN gaps break the curve into contiguous segments without corrupting neighboring stacks.
export function computeStackedSeries(traces) {
    const safeTraces = Array.isArray(traces) ? traces : [];
    const maxLen = safeTraces.reduce((acc, t) => Math.max(acc, t?.x?.length || 0, t?.y?.length || 0), 0);
    const runningTotals = new Array(maxLen).fill(0);
    let maxY = 0;

    const stacked = safeTraces.map((trace) => {
        const xs = trace?.x || [];
        const ys = trace?.y || [];
        const tooltips = trace?.tooltips || [];
        const points = [];

        for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
            const tMs = parseTimestampMs(xs[i]);
            const rawY = ys[i];
            if (!Number.isFinite(tMs) || rawY === null || rawY === undefined || !Number.isFinite(Number(rawY))) {
                points.push(null);
                continue;
            }
            const val = Number(rawY);
            const y0 = runningTotals[i];
            const y1 = y0 + val;
            runningTotals[i] = y1;
            if (y1 > maxY) {
                maxY = y1;
            }
            points.push({
                tMs,
                rawY: val,
                y0,
                y1,
                tooltip: tooltips[i] ?? ''
            });
        }

        return {
            name: decodeHtmlEntities(trace?.name || 'Value'),
            points
        };
    });

    return { stacked, maxY };
}

// Computes human-friendly Y-axis ticks starting at 0 (matching Plotly's rangemode: "tozero").
export function computeNiceYAxis(maxValue, targetTicks = 5) {
    const safeMax = Number.isFinite(maxValue) && maxValue > 0 ? maxValue : 1;
    const rawStep = safeMax / Math.max(1, targetTicks);
    const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const normalized = rawStep / magnitude;
    let niceFactor;
    if (normalized <= 1) {
        niceFactor = 1;
    } else if (normalized <= 2) {
        niceFactor = 2;
    } else if (normalized <= 2.5) {
        niceFactor = 2.5;
    } else if (normalized <= 5) {
        niceFactor = 5;
    } else {
        niceFactor = 10;
    }
    const step = niceFactor * magnitude;
    const axisMax = Math.ceil(safeMax / step) * step;
    const ticks = [];
    // Guard against floating-point drift on the top tick.
    const count = Math.min(12, Math.round(axisMax / step));
    for (let i = 0; i <= count; i++) {
        ticks.push(Number((i * step).toPrecision(12)));
    }
    return { max: ticks[ticks.length - 1] || 1, ticks };
}

export function formatAxisNumber(value) {
    if (value === 0) {
        return '0';
    }
    const abs = Math.abs(value);
    if (abs >= 1e9) {
        return `${Number((value / 1e9).toFixed(2))}B`;
    }
    if (abs >= 1e6) {
        return `${Number((value / 1e6).toFixed(2))}M`;
    }
    if (abs >= 1e4) {
        return `${Number((value / 1e3).toFixed(1))}k`;
    }
    if (abs < 0.001) {
        return value.toExponential(1);
    }
    return String(Number(value.toFixed(4)));
}

// Formats X-axis time ticks matching the serverLocale contract (`%H:%M:%S` vs `%-I:%M:%S %p` + periods).
export function formatTimeTick(timestampMs, serverLocale) {
    const d = new Date(timestampMs);
    if (Number.isNaN(d.getTime())) {
        return '';
    }
    const pad2 = (n) => (n < 10 ? `0${n}` : String(n));
    const hours24 = d.getHours();
    const mins = pad2(d.getMinutes());
    const secs = pad2(d.getSeconds());
    const fmt = serverLocale?.time || '%H:%M:%S';
    const is12Hour = fmt.includes('%I') || fmt.includes('%-I') || fmt.includes('%p');
    if (is12Hour) {
        const hours12 = hours24 % 12 || 12;
        const periods = Array.isArray(serverLocale?.periods) && serverLocale.periods.length >= 2
            ? serverLocale.periods
            : ['AM', 'PM'];
        const period = hours24 < 12 ? periods[0] : periods[1];
        return period ? `${hours12}:${mins}:${secs} ${period}` : `${hours12}:${mins}:${secs}`;
    }
    return `${pad2(hours24)}:${mins}:${secs}`;
}

// Fritsch-Carlson monotone cubic Hermite spline path builder.
// Produces smooth curves between points without ever overshooting local extrema (e.g. dipping below 0).
export function buildMonotoneSplinePath(pts) {
    const n = pts.length;
    if (n === 0) {
        return '';
    }
    if (n === 1) {
        return `M${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}`;
    }
    if (n === 2) {
        return `M${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}L${pts[1].x.toFixed(2)},${pts[1].y.toFixed(2)}`;
    }

    const dx = new Array(n - 1);
    const slope = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
        dx[i] = pts[i + 1].x - pts[i].x;
        slope[i] = dx[i] !== 0 ? (pts[i + 1].y - pts[i].y) / dx[i] : 0;
    }

    const tangents = new Array(n);
    tangents[0] = slope[0];
    tangents[n - 1] = slope[n - 2];
    for (let i = 1; i < n - 1; i++) {
        if (slope[i - 1] * slope[i] <= 0) {
            tangents[i] = 0;
        } else {
            const w1 = (2 * dx[i]) + dx[i - 1];
            const w2 = dx[i] + (2 * dx[i - 1]);
            tangents[i] = (w1 + w2) / ((w1 / slope[i - 1]) + (w2 / slope[i]));
        }
    }

    let d = `M${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}`;
    for (let i = 0; i < n - 1; i++) {
        const h = dx[i] / 3;
        const cp1x = pts[i].x + h;
        const cp1y = pts[i].y + (tangents[i] * h);
        const cp2x = pts[i + 1].x - h;
        const cp2y = pts[i + 1].y - (tangents[i + 1] * h);
        d += `C${cp1x.toFixed(2)},${cp1y.toFixed(2)},${cp2x.toFixed(2)},${cp2y.toFixed(2)},${pts[i + 1].x.toFixed(2)},${pts[i + 1].y.toFixed(2)}`;
    }
    return d;
}

// ---------------------------------------------------------------------------------------------------------------------
// DOM / SVG chart instance
// ---------------------------------------------------------------------------------------------------------------------

function createChartInstance(container, initialTraces, initialExemplars, initialStartTime, initialEndTime, serverLocale, chartInterop) {
    let traces = initialTraces || [];
    let exemplarTrace = initialExemplars || { name: '', x: [], y: [], tooltips: [], traceData: [] };
    let rangeStartTime = initialStartTime;
    let rangeEndTime = initialEndTime;
    let hoveredExemplar = null;
    let hitPoints = [];
    let plotRect = null;

    const root = document.createElement('div');
    root.style.position = 'relative';
    root.style.width = '100%';
    root.style.height = '100%';
    root.style.userSelect = 'none';

    const legendEl = document.createElement('div');
    legendEl.style.display = 'flex';
    legendEl.style.flexWrap = 'wrap';
    legendEl.style.alignItems = 'center';
    legendEl.style.gap = '4px 16px';
    legendEl.style.padding = '4px 16px 4px 56px';
    legendEl.style.minHeight = '28px';
    legendEl.style.fontSize = '12px';
    legendEl.style.lineHeight = '1.3';

    const svgWrap = document.createElement('div');
    svgWrap.style.position = 'relative';
    svgWrap.style.width = '100%';
    svgWrap.style.flex = '1 1 auto';
    svgWrap.style.minHeight = '0';

    root.style.display = 'flex';
    root.style.flexDirection = 'column';

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.style.display = 'block';
    svg.style.width = '100%';
    svg.style.height = '100%';
    svg.style.overflow = 'visible';

    const tooltip = document.createElement('div');
    tooltip.className = 'aspire-chart-tooltip';
    tooltip.style.position = 'absolute';
    tooltip.style.pointerEvents = 'none';
    tooltip.style.display = 'none';
    tooltip.style.padding = '6px 10px';
    tooltip.style.borderRadius = '4px';
    tooltip.style.fontSize = '12px';
    tooltip.style.lineHeight = '1.4';
    tooltip.style.whiteSpace = 'nowrap';
    tooltip.style.zIndex = '10';
    tooltip.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.16)';

    svgWrap.appendChild(svg);
    svgWrap.appendChild(tooltip);
    root.appendChild(legendEl);
    root.appendChild(svgWrap);
    container.replaceChildren(root);

    let spikeLine = null;
    let hoverRing = null;

    function renderLegend(themeColors, stackedSeries) {
        legendEl.replaceChildren();
        legendEl.style.fontFamily = themeColors.fontFamily;
        legendEl.style.color = themeColors.textColor;

        for (let i = 0; i < stackedSeries.length; i++) {
            const color = themeColors.series[i % themeColors.series.length];
            const item = document.createElement('span');
            item.style.display = 'inline-flex';
            item.style.alignItems = 'center';
            item.style.gap = '6px';

            const swatch = document.createElement('span');
            swatch.style.display = 'inline-block';
            swatch.style.width = '18px';
            swatch.style.height = '2px';
            swatch.style.backgroundColor = color;
            swatch.style.borderRadius = '1px';

            const label = document.createElement('span');
            label.textContent = stackedSeries[i].name;

            item.appendChild(swatch);
            item.appendChild(label);
            legendEl.appendChild(item);
        }

        if (exemplarTrace?.name && exemplarTrace.x?.length > 0) {
            const item = document.createElement('span');
            item.style.display = 'inline-flex';
            item.style.alignItems = 'center';
            item.style.gap = '6px';

            const dot = document.createElement('span');
            dot.style.display = 'inline-block';
            dot.style.width = '9px';
            dot.style.height = '9px';
            dot.style.borderRadius = '50%';
            dot.style.backgroundColor = themeColors.pointColor;

            const label = document.createElement('span');
            label.textContent = decodeHtmlEntities(exemplarTrace.name);

            item.appendChild(dot);
            item.appendChild(label);
            legendEl.appendChild(item);
        }
    }

    function render() {
        const display = window.getComputedStyle(root).display;
        if (!display || display === 'none') {
            return;
        }

        const themeColors = getThemeColors();
        root.style.backgroundColor = themeColors.backgroundColor;

        const { stacked, maxY: stackedMaxY } = computeStackedSeries(traces);
        renderLegend(themeColors, stacked);

        const rect = svgWrap.getBoundingClientRect();
        const width = Math.max(200, Math.floor(rect.width || container.clientWidth || 600));
        const height = Math.max(120, Math.floor(rect.height || (container.clientHeight - legendEl.offsetHeight) || 320));

        const margin = { top: 8, right: 16, bottom: 32, left: 56 };
        const plotW = Math.max(40, width - margin.left - margin.right);
        const plotH = Math.max(40, height - margin.top - margin.bottom);
        plotRect = { left: margin.left, top: margin.top, width: plotW, height: plotH };

        // Determine X-axis time bounds.
        const t1 = parseTimestampMs(rangeEndTime);
        const t2 = parseTimestampMs(rangeStartTime);
        let minT = Number.isFinite(t1) && Number.isFinite(t2) ? Math.min(t1, t2) : NaN;
        let maxT = Number.isFinite(t1) && Number.isFinite(t2) ? Math.max(t1, t2) : NaN;
        if (!Number.isFinite(minT) || !Number.isFinite(maxT) || minT === maxT) {
            minT = Date.now() - 60000;
            maxT = Date.now();
        }

        // Include exemplar Y values in Y-axis max calculation.
        let maxY = stackedMaxY;
        const exXs = exemplarTrace?.x || [];
        const exYs = exemplarTrace?.y || [];
        for (let i = 0; i < exYs.length; i++) {
            const v = Number(exYs[i]);
            if (Number.isFinite(v) && v > maxY) {
                maxY = v;
            }
        }

        const yAxis = computeNiceYAxis(maxY, 5);
        const xScale = (tMs) => margin.left + (((tMs - minT) / (maxT - minT)) * plotW);
        const yScale = (val) => margin.top + plotH - ((val / yAxis.max) * plotH);

        svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        svg.replaceChildren();

        const clipId = `aspire-chart-clip-${container.id || 'chart'}`;
        const defs = svgEl('defs');
        const clipPath = svgEl('clipPath', { id: clipId });
        clipPath.appendChild(svgEl('rect', { x: margin.left, y: margin.top - 4, width: plotW, height: plotH + 8 }));
        defs.appendChild(clipPath);
        svg.appendChild(defs);

        // Y-axis dotted gridlines & labels.
        const gridGroup = svgEl('g');
        for (const tickVal of yAxis.ticks) {
            const py = yScale(tickVal);
            gridGroup.appendChild(svgEl('line', {
                x1: margin.left,
                y1: py,
                x2: margin.left + plotW,
                y2: py,
                stroke: themeColors.gridColor,
                'stroke-width': 1,
                'stroke-dasharray': '2 3'
            }));
            const label = svgEl('text', {
                x: margin.left - 8,
                y: py + 4,
                'text-anchor': 'end',
                fill: themeColors.mutedTextColor,
                'font-size': 11,
                'font-family': themeColors.fontFamily
            });
            label.textContent = formatAxisNumber(tickVal);
            gridGroup.appendChild(label);
        }
        svg.appendChild(gridGroup);

        // X-axis line, outside ticks, and locale-formatted time labels.
        const xAxisGroup = svgEl('g');
        const axisY = margin.top + plotH;
        xAxisGroup.appendChild(svgEl('line', {
            x1: margin.left,
            y1: axisY,
            x2: margin.left + plotW,
            y2: axisY,
            stroke: themeColors.strokeColor,
            'stroke-width': 1
        }));

        const xTickCount = Math.max(2, Math.min(8, Math.floor(plotW / 110)));
        for (let i = 0; i <= xTickCount; i++) {
            const frac = i / xTickCount;
            const tMs = minT + (frac * (maxT - minT));
            const px = margin.left + (frac * plotW);
            xAxisGroup.appendChild(svgEl('line', {
                x1: px,
                y1: axisY,
                x2: px,
                y2: axisY + 4,
                stroke: themeColors.strokeColor,
                'stroke-width': 1
            }));
            const label = svgEl('text', {
                x: px,
                y: axisY + 18,
                'text-anchor': i === 0 ? 'start' : (i === xTickCount ? 'end' : 'middle'),
                fill: themeColors.mutedTextColor,
                'font-size': 11,
                'font-family': themeColors.fontFamily
            });
            label.textContent = formatTimeTick(tMs, serverLocale);
            xAxisGroup.appendChild(label);
        }
        svg.appendChild(xAxisGroup);

        // Stacked area fills & lines (drawn in reverse trace order so trace 0 sits on top when equal).
        const seriesGroup = svgEl('g', { 'clip-path': `url(#${clipId})` });
        hitPoints = [];

        for (let i = stacked.length - 1; i >= 0; i--) {
            const series = stacked[i];
            const color = themeColors.series[i % themeColors.series.length];
            const fillColor = withAlpha(color, themeColors.isDark ? 0.22 : 0.16);

            // Split contiguous non-null segments.
            let seg = [];
            const flushSegment = () => {
                if (seg.length === 0) {
                    return;
                }
                const topPts = seg.map(p => ({ x: xScale(p.tMs), y: yScale(p.y1) }));
                const bottomPts = seg.map(p => ({ x: xScale(p.tMs), y: yScale(p.y0) })).reverse();

                const topPath = buildMonotoneSplinePath(topPts);
                if (seg.length >= 2) {
                    const bottomPath = buildMonotoneSplinePath(bottomPts);
                    const areaD = `${topPath}L${bottomPts[0].x.toFixed(2)},${bottomPts[0].y.toFixed(2)}${bottomPath.slice(bottomPath.indexOf('C') >= 0 ? bottomPath.indexOf('C') : bottomPath.indexOf('L'))}Z`;
                    seriesGroup.appendChild(svgEl('path', {
                        d: areaD,
                        fill: fillColor,
                        stroke: 'none'
                    }));
                }

                seriesGroup.appendChild(svgEl('path', {
                    d: topPath,
                    fill: 'none',
                    stroke: color,
                    'stroke-width': 2,
                    'stroke-linejoin': 'round',
                    'stroke-linecap': 'round'
                }));

                for (let k = 0; k < seg.length; k++) {
                    hitPoints.push({
                        x: topPts[k].x,
                        y: topPts[k].y,
                        color,
                        tooltip: seg[k].tooltip,
                        isExemplar: false
                    });
                }
                seg = [];
            };

            for (const p of series.points) {
                if (p === null) {
                    flushSegment();
                } else {
                    seg.push(p);
                }
            }
            flushSegment();
        }

        // Exemplar scatter points on top of all area traces.
        const exTooltips = exemplarTrace?.tooltips || [];
        const exData = exemplarTrace?.traceData || [];
        for (let i = 0; i < Math.min(exXs.length, exYs.length); i++) {
            const tMs = parseTimestampMs(exXs[i]);
            const v = Number(exYs[i]);
            if (!Number.isFinite(tMs) || !Number.isFinite(v)) {
                continue;
            }
            const cx = xScale(tMs);
            const cy = yScale(v);
            seriesGroup.appendChild(svgEl('circle', {
                cx,
                cy,
                r: 4.5,
                fill: themeColors.pointColor,
                stroke: themeColors.backgroundColor,
                'stroke-width': 2
            }));
            hitPoints.push({
                x: cx,
                y: cy,
                color: themeColors.pointColor,
                tooltip: exTooltips[i] ?? '',
                isExemplar: true,
                traceId: exData[i]?.traceId,
                spanId: exData[i]?.spanId
            });
        }
        svg.appendChild(seriesGroup);

        // Interactive vertical crosshair spike and hover ring.
        spikeLine = svgEl('line', {
            x1: 0,
            y1: margin.top,
            x2: 0,
            y2: margin.top + plotH,
            stroke: themeColors.mutedTextColor,
            'stroke-width': 1,
            'stroke-dasharray': '2 3',
            visibility: 'hidden',
            'pointer-events': 'none'
        });
        hoverRing = svgEl('circle', {
            cx: 0,
            cy: 0,
            r: 5,
            fill: 'none',
            stroke: themeColors.textColor,
            'stroke-width': 2,
            visibility: 'hidden',
            'pointer-events': 'none'
        });
        svg.appendChild(spikeLine);
        svg.appendChild(hoverRing);

        // Invisible overlay capturing pointer interactions across the plot area.
        const overlay = svgEl('rect', {
            x: margin.left,
            y: margin.top,
            width: plotW,
            height: plotH,
            fill: 'transparent',
            class: 'nsewdrag'
        });
        overlay.style.cursor = 'default';
        overlay.addEventListener('mousemove', (e) => handleHover(e, overlay, themeColors));
        overlay.addEventListener('mouseleave', () => clearHover(overlay));
        overlay.addEventListener('mousedown', () => {
            if (hoveredExemplar && hoveredExemplar.traceId && hoveredExemplar.spanId && chartInterop) {
                chartInterop.invokeMethodAsync('ViewSpan', hoveredExemplar.traceId, hoveredExemplar.spanId);
            }
        });
        svg.appendChild(overlay);
    }

    function handleHover(event, overlay, themeColors) {
        if (!plotRect || hitPoints.length === 0) {
            clearHover(overlay);
            return;
        }
        const svgBounds = svg.getBoundingClientRect();
        const mx = event.clientX - svgBounds.left;
        const my = event.clientY - svgBounds.top;

        // Prioritize exemplar dots within a 14px click radius; otherwise pick closest data point.
        let best = null;
        let bestDistSq = Infinity;
        let bestExemplar = null;
        let bestExemplarDistSq = 14 * 14;

        for (const pt of hitPoints) {
            if (pt.x < plotRect.left - 2 || pt.x > plotRect.left + plotRect.width + 2) {
                continue;
            }
            const dx = pt.x - mx;
            const dy = pt.y - my;
            const dSq = (dx * dx) + (dy * dy);
            if (pt.isExemplar && dSq <= bestExemplarDistSq) {
                bestExemplarDistSq = dSq;
                bestExemplar = pt;
            }
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                best = pt;
            }
        }

        const chosen = bestExemplar || (bestDistSq <= 64 * 64 ? best : null);
        if (!chosen) {
            clearHover(overlay);
            return;
        }

        hoveredExemplar = chosen.isExemplar ? chosen : null;
        overlay.style.cursor = hoveredExemplar ? 'pointer' : 'default';

        spikeLine.setAttribute('x1', chosen.x);
        spikeLine.setAttribute('x2', chosen.x);
        spikeLine.setAttribute('visibility', 'visible');

        hoverRing.setAttribute('cx', chosen.x);
        hoverRing.setAttribute('cy', chosen.y);
        hoverRing.setAttribute('stroke', chosen.color);
        hoverRing.setAttribute('visibility', 'visible');

        renderTooltip(chosen, themeColors, svgBounds.width, svgBounds.height);
    }

    function renderTooltip(point, themeColors, containerW, containerH) {
        const lines = parseTooltipLines(point.tooltip);
        if (lines.length === 0) {
            tooltip.style.display = 'none';
            return;
        }

        tooltip.replaceChildren();
        tooltip.style.fontFamily = themeColors.fontFamily;
        if (point.isExemplar) {
            tooltip.style.backgroundColor = themeColors.pointColor;
            tooltip.style.border = `1px solid ${themeColors.pointColor}`;
            tooltip.style.color = themeColors.pointTextColor;
        } else {
            tooltip.style.backgroundColor = themeColors.surfaceColor;
            tooltip.style.border = `1px solid ${themeColors.strokeColor}`;
            tooltip.style.color = themeColors.textColor;
        }

        for (const segments of lines) {
            const lineEl = document.createElement('div');
            for (const seg of segments) {
                if (seg.bold) {
                    const b = document.createElement('strong');
                    b.textContent = seg.text;
                    lineEl.appendChild(b);
                } else {
                    lineEl.appendChild(document.createTextNode(seg.text));
                }
            }
            tooltip.appendChild(lineEl);
        }

        tooltip.style.display = 'block';
        const tw = tooltip.offsetWidth;
        const th = tooltip.offsetHeight;
        let left = point.x + 12;
        if (left + tw > containerW - 4) {
            left = Math.max(4, point.x - tw - 12);
        }
        let top = point.y - (th / 2);
        top = Math.max(4, Math.min(containerH - th - 4, top));
        tooltip.style.left = `${left}px`;
        tooltip.style.top = `${top}px`;
    }

    function clearHover(overlay) {
        hoveredExemplar = null;
        if (overlay) {
            overlay.style.cursor = 'default';
        }
        spikeLine?.setAttribute('visibility', 'hidden');
        hoverRing?.setAttribute('visibility', 'hidden');
        tooltip.style.display = 'none';
    }

    const resizeObserver = new ResizeObserver(() => {
        if (!root.isConnected) {
            resizeObserver.disconnect();
            return;
        }
        render();
    });
    resizeObserver.observe(root);

    return {
        render,
        update(nextTraces, nextExemplars, nextStart, nextEnd) {
            traces = nextTraces || [];
            exemplarTrace = nextExemplars || { name: '', x: [], y: [], tooltips: [], traceData: [] };
            rangeStartTime = nextStart;
            rangeEndTime = nextEnd;
            render();
        },
        dispose() {
            resizeObserver.disconnect();
        }
    };
}

function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
            el.setAttribute(k, String(v));
        }
    }
    return el;
}

function getThemeColors() {
    const style = getComputedStyle(document.body);
    const isDark = document.documentElement.dataset.theme === 'dark';
    return {
        isDark,
        series: isDark ? darkSeriesColors : lightSeriesColors,
        backgroundColor: style.getPropertyValue('--colorNeutralBackground2').trim() || 'transparent',
        surfaceColor: style.getPropertyValue('--colorNeutralBackground1').trim() || '#ffffff',
        textColor: style.getPropertyValue('--colorNeutralForeground1').trim() || '#1a1a1a',
        mutedTextColor: style.getPropertyValue('--colorNeutralForeground3').trim() || '#666666',
        gridColor: style.getPropertyValue('--colorNeutralStroke2').trim() || '#d2d2d2',
        strokeColor: style.getPropertyValue('--colorNeutralStroke1').trim() || '#d2d2d2',
        pointColor: style.getPropertyValue('--colorBrandBackground').trim() || '#512bd4',
        pointTextColor: style.getPropertyValue('--colorNeutralForegroundOnBrand').trim() || '#ffffff',
        fontFamily: style.fontFamily
    };
}

function withAlpha(hexColor, alpha) {
    const r = parseInt(hexColor.substring(1, 3), 16);
    const g = parseInt(hexColor.substring(3, 5), 16);
    const b = parseInt(hexColor.substring(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
