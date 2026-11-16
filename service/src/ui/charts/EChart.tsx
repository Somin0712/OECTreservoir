import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { LineChart, ScatterChart, BarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent, MarkAreaComponent, MarkLineComponent, DataZoomComponent, TitleComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([LineChart, ScatterChart, BarChart, GridComponent, TooltipComponent, LegendComponent, MarkAreaComponent, MarkLineComponent, DataZoomComponent, TitleComponent, CanvasRenderer]);

export type EOption = echarts.EChartsCoreOption;

export function EChart({ option, height = 260, testId, onClick }: { option: EOption; height?: number; testId?: string; onClick?: (p: any) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  useEffect(() => {
    if (!el.current) return;
    chart.current = echarts.init(el.current, undefined, { renderer: 'canvas' });
    const ro = new ResizeObserver(() => chart.current?.resize());
    ro.observe(el.current);
    return () => { ro.disconnect(); chart.current?.dispose(); chart.current = null; };
  }, []);
  useEffect(() => { chart.current?.setOption(option, { notMerge: true, lazyUpdate: true }); }, [option]);
  useEffect(() => {
    const c = chart.current; if (!c || !onClick) return;
    c.on('click', onClick); return () => { c.off('click', onClick); };
  }, [onClick]);
  return <div ref={el} data-testid={testId} style={{ height, width: '100%' }} />;
}

export const AXIS = {
  nameTextStyle: { color: '#4f595c', fontSize: 12 },
  axisLabel: { color: '#4f595c', fontSize: 11 },
  axisLine: { lineStyle: { color: '#949ea1' } },
  splitLine: { lineStyle: { color: '#eceff0' } },
};
export const FONT = { fontFamily: '"Noto Sans KR", "Malgun Gothic", sans-serif' };
