import { CasePage } from "@/components/cases/case-tracker";

// O caso vem no fim do endereço (#id), porque os casos só existem no browser.
export default function Page() {
  return <CasePage kind="chargebacks" />;
}
