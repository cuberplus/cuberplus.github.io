import { Chart, type Plugin } from 'chart.js';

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
        const { legend, tooltip, title, subtitle } = chart.options.plugins ?? {};
        if (legend) {
            if (legend.labels) legend.labels.font = { ...legend.labels.font, family };
            if (legend.title) legend.title.font = { ...legend.title.font, family };
        }
        if (tooltip) {
            tooltip.titleFont = { ...tooltip.titleFont, family };
            tooltip.bodyFont = { ...tooltip.bodyFont, family };
            tooltip.footerFont = { ...tooltip.footerFont, family };
        }
        if (title) title.font = { ...title.font, family };
        if (subtitle) subtitle.font = { ...subtitle.font, family };
    },
};

export function refreshChartFonts(): void {
    void document.fonts?.ready.then(() => {
        for (const chart of Object.values(Chart.instances)) chart.update('none');
    });
}
