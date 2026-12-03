import { PeriodReports } from "@/components/reports/period-reports";
import { WithStorePicker } from "@/components/profit-sheet/profit-stores";

export default function Page() {
  return (
    <WithStorePicker base="/monthly-reports" title="Monthly Reports" subtitle="Escolha uma loja para ver o fecho mensal." cta="Abrir Monthly Reports" period="month">
      <PeriodReports period="month" />
    </WithStorePicker>
  );
}
