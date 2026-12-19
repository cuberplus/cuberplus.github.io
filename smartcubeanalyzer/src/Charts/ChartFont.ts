import { Chart, type Plugin } from 'chart.js';

const requestedFamilies = new WeakMap<Chart, string>();

export const chartFont: Plugin = {
    id: 'theme-font',
    beforeUpdate(chart) {
        const family = getComputedStyle(chart.canvas).fontFamily;
        if (!family) return;
        chart.options.font = { ...chart.options.font, family };
        for (const scale of Object.values(chart.options.scales ?? {})) {
            if (scale?.ticks) scale.ticks.font = { ...scale.ticks.font, family };
            if (scale && 'title' in scale && scale.title) scale.title.font = { ...scale.title.font, family };
        }
        // Built-in plugins have already resolved their options before this hook.
        for (const legend of [chart.options.plugins?.legend, chart.legend?.options]) if (legend) {
            if (legend.labels) legend.labels.font = { ...legend.labels.font, family };
            if (legend.title) legend.title.font = { ...legend.title.font, family };
        }
        for (const tooltip of [chart.options.plugins?.tooltip, chart.tooltip?.options]) if (tooltip) {
            tooltip.titleFont = { ...tooltip.titleFont, family };
            tooltip.bodyFont = { ...tooltip.bodyFont, family };
            tooltip.footerFont = { ...tooltip.footerFont, family };
        }
        const { title, subtitle } = chart.options.plugins ?? {};
        if (title) title.font = { ...title.font, family };
        if (subtitle) subtitle.font = { ...subtitle.font, family };
        if (requestedFamilies.get(chart) !== family) {
            requestedFamilies.set(chart, family);
            const font = `${chart.options.font?.size ?? 12}px ${family}`, fonts = document.fonts;
            if (fonts && !fonts.check(font)) void fonts.load(font).then(() => {
                if (Chart.instances[chart.id] === chart && requestedFamilies.get(chart) === family) chart.update('none');
            }).catch(() => { /* Keep the fallback font if the web font is unavailable. */ });
        }
    },
};

export function refreshChartFonts(): void {
    void document.fonts?.ready.then(() => {
        for (const chart of Object.values(Chart.instances)) chart.update('none');
    });
}
