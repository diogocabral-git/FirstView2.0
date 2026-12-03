import { WeekReports } from "@/components/reports/week-reports";
import { WithStorePicker } from "@/components/profit-sheet/profit-stores";

export default function Page() {
  return (
    <WithStorePicker base="/week-reports" title="Week Reports" subtitle="Escolha uma loja para ver o resumo semanal." cta="Abrir Week Reports" period="week">
      <WeekReports />
    </WithStorePicker>
  );
}
