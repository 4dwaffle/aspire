// Licensed to the .NET Foundation under one or more agreements.
// The .NET Foundation licenses this file to you under the MIT license.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
    buildMonotoneSplinePath,
    computeNiceYAxis,
    computeStackedSeries,
    decodeHtmlEntities,
    formatAxisNumber,
    formatTimeTick,
    parseTooltipLines,
} from "../../../src/Aspire.Dashboard/wwwroot/js/app-metrics.js";

test("computeStackedSeries accumulates stacked y0/y1 values and preserves null gaps", () => {
    const t0 = "2026-01-01T12:00:00Z";
    const t1 = "2026-01-01T12:00:05Z";
    const t2 = "2026-01-01T12:00:10Z";
    const { stacked, maxY } = computeStackedSeries([
        { name: "P50 &amp; avg", x: [t0, t1, t2], y: [10, null, 20], tooltips: ["a", null, "c"] },
        { name: "P90", x: [t0, t1, t2], y: [5, 15, 10], tooltips: ["d", "e", "f"] },
    ]);

    assert.equal(stacked[0].name, "P50 & avg");
    assert.equal(stacked[0].points[0].y0, 0);
    assert.equal(stacked[0].points[0].y1, 10);
    assert.equal(stacked[0].points[1], null);
    assert.equal(stacked[1].points[0].y0, 10);
    assert.equal(stacked[1].points[0].y1, 15);
    assert.equal(stacked[1].points[1].y0, 0);
    assert.equal(stacked[1].points[1].y1, 15);
    assert.equal(stacked[1].points[2].y0, 20);
    assert.equal(stacked[1].points[2].y1, 30);
    assert.equal(maxY, 30);
});

test("computeNiceYAxis starts at zero and covers max value with clean steps", () => {
    const axis = computeNiceYAxis(0.073, 5);
    assert.equal(axis.ticks[0], 0);
    assert.ok(axis.max >= 0.073);
    assert.ok(axis.ticks.length >= 3 && axis.ticks.length <= 10);

    const zeroAxis = computeNiceYAxis(0, 5);
    assert.equal(zeroAxis.ticks[0], 0);
    assert.equal(zeroAxis.max, 1);
});

test("formatAxisNumber formats small and large magnitudes concisely", () => {
    assert.equal(formatAxisNumber(0), "0");
    assert.equal(formatAxisNumber(42.5), "42.5");
    assert.equal(formatAxisNumber(25000), "25k");
    assert.equal(formatAxisNumber(2500000), "2.5M");
});

test("formatTimeTick honors 24-hour and 12-hour server locales", () => {
    const localDate = new Date(2026, 0, 1, 15, 4, 9);
    assert.equal(formatTimeTick(localDate.getTime(), { time: "%H:%M:%S", periods: ["AM", "PM"] }), "15:04:09");
    assert.equal(formatTimeTick(localDate.getTime(), { time: "%-I:%M:%S %p", periods: ["AM", "PM"] }), "3:04:09 PM");
});

test("parseTooltipLines decodes entities safely without allowing arbitrary HTML", () => {
    const lines = parseTooltipLines("<b>Name-&lt;b&gt;Bold&lt;/b&gt;</b><br />Value: 1 ms<br />Time: 12:00:00");
    assert.deepEqual(lines, [
        [{ text: "Name-<b>Bold</b>", bold: true }],
        [{ text: "Value: 1 ms", bold: false }],
        [{ text: "Time: 12:00:00", bold: false }],
    ]);
    assert.equal(decodeHtmlEntities("a &lt; b &amp; &quot;c&quot; &#39;d&#39;"), 'a < b & "c" \'d\'');
});

test("buildMonotoneSplinePath handles 1, 2, and N points without NaN", () => {
    assert.equal(buildMonotoneSplinePath([]), "");
    assert.equal(buildMonotoneSplinePath([{ x: 10, y: 20 }]), "M10.00,20.00");
    assert.equal(buildMonotoneSplinePath([{ x: 0, y: 0 }, { x: 10, y: 10 }]), "M0.00,0.00L10.00,10.00");
    const d = buildMonotoneSplinePath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 50 }, { x: 30, y: 0 }]);
    assert.ok(d.startsWith("M0.00,0.00C"));
    assert.ok(!d.includes("NaN"));
});
