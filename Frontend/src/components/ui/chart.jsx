import * as React from 'react';
import { cn } from '@/lib/utils';

const ChartContext = React.createContext({ config: {} });

function ChartContainer({ className, children, config = {}, ...props }) {
  return (
    <ChartContext.Provider value={{ config }}>
      <div data-slot="chart" className={cn('flex aspect-video justify-center text-xs', className)} {...props}>
        {children}
      </div>
    </ChartContext.Provider>
  );
}

const ChartStyle = () => null;
const ChartTooltip = () => null;
const ChartTooltipContent = () => null;
const ChartLegendContent = () => null;

export {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegendContent,
  ChartStyle,
};
