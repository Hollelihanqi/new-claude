import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { LineChart, PieChart } from "echarts/charts";
import { GridComponent, TooltipComponent, LegendComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";

import type { EChartsOption } from "echarts";

echarts.use([LineChart, PieChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer]);

// 高度不写死：由外层 flex 布局分配（两张图表卡等分页面剩余高度），
// 容器尺寸变化由 ResizeObserver 驱动 echarts.resize()。
export default function UsageChart({ option, className }: { option: EChartsOption; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const inst = useRef<echarts.ECharts | null>(null);
  const latestOption = useRef(option);
  latestOption.current = option;
  useEffect(() => {
    if (!ref.current) return;
    const onResize = () => {
      const el = ref.current;
      // 页面隐藏时容器宽高为 0，此时不初始化，
      // 等可见后 ResizeObserver 再次回调再 init/resize。
      if (!el?.clientWidth || !el.clientHeight) return;
      if (!inst.current) {
        inst.current = echarts.init(el);
        inst.current.setOption(latestOption.current, true);
      } else inst.current.resize();
    };
    const observer = new ResizeObserver(onResize);
    observer.observe(ref.current);
    onResize();
    return () => {
      observer.disconnect();
      inst.current?.dispose();
      // StrictMode 会先执行一次 cleanup 再重新挂载；不置空会对已销毁实例 resize。
      inst.current = null;
    };
  }, []);
  useEffect(() => {
    if (inst.current) inst.current.setOption(option, true);
  }, [option]);
  return <div ref={ref} className={className} style={{ width: "100%" }} />;
}
