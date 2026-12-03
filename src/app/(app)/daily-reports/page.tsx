import { DailyReports } from "@/components/reports/daily-reports";
import { WithStorePicker } from "@/components/profit-sheet/profit-stores";

export default function Page() {
  return (
    <WithStorePicker base="/daily-reports" title="Daily Reports" subtitle="Escolha uma loja para ver o resumo de cada dia." cta="Abrir Daily Reports" period="day">
      <DailyReports />
    </WithStorePicker>
  );
}
