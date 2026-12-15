import {
  LayoutDashboard, FileSpreadsheet, Wallet, Rss,
  Eye, Tag, Gauge, GraduationCap, Undo2, ClipboardCheck, CreditCard, ShieldAlert, ListTodo, Users, CalendarDays, CalendarRange, CalendarClock, PackageCheck,
  type LucideIcon,
} from "lucide-react";

export type NavItem = { label: string; href: string; icon: LucideIcon; description?: string };
export type NavGroup = { label: string; items: NavItem[] };

export const navigation: NavGroup[] = [
  {
    label: "Loja",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
      { label: "Profit Sheet", href: "/profit-sheet", icon: FileSpreadsheet, description: "Lucro diário por loja: receita, COGS, anúncios e despesas." },
      { label: "Despesas", href: "/expenses", icon: Wallet, description: "Despesas fixas e variáveis (operações, equipa, pessoais, extra)." },
      { label: "Reembolsos de Fornecedores", href: "/supplier-refunds", icon: PackageCheck, description: "Valores que os fornecedores devolveram, por dia e por encomenda." },
    ],
  },
  {
    label: "Marketing",
    items: [
      { label: "Product Feed", href: "/product-feed", icon: Rss, description: "Feed de produtos para Meta e Google." },
      { label: "Alertas BER", href: "/ber-alerts", icon: Gauge, description: "Produtos com Breakeven ROAS fora do ideal (1,50 a 1,70), por loja e coleção." },
      { label: "Learning sheet", href: "/learning-sheet", icon: GraduationCap, description: "As coleções que mais venderam em cada mercado e em cada altura do ano." },
      { label: "Competitors", href: "/competitors", icon: Eye, description: "Acompanhamento de lojas e anúncios concorrentes." },
      { label: "Brands", href: "/brands", icon: Tag, description: "Marcas que acompanhas, com as lojas e os anúncios de cada uma." },
    ],
  },
  {
    label: "Customer Support",
    items: [
      { label: "Reembolsos", href: "/refunds", icon: Undo2, description: "Pedidos de reembolso dos clientes e como foram resolvidos." },
      { label: "Chargebacks", href: "/chargebacks", icon: CreditCard, description: "Chargebacks recebidos, valores e prazos de resposta." },
      { label: "Disputas e reclamações", href: "/disputes", icon: ShieldAlert, description: "Reclamações dos clientes e disputas de pagamento." },
      { label: "Aprovações", href: "/approvals", icon: ClipboardCheck, description: "Pedidos de reembolso e disputas à espera da tua decisão (só o dono e os administradores veem)." },
    ],
  },
  {
    label: "Reports",
    items: [
      { label: "Daily Reports", href: "/daily-reports", icon: CalendarClock, description: "Resumo de cada dia: vendas, anúncios, lucro e reembolsos." },
      { label: "Week Reports", href: "/week-reports", icon: CalendarRange, description: "Resumo semanal e comparação com a semana anterior." },
      { label: "Monthly Reports", href: "/monthly-reports", icon: CalendarDays, description: "Fecho mensal: receita, custos, lucro e margem." },
    ],
  },
  {
    label: "Equipa",
    items: [
      { label: "Tarefas", href: "/tasks", icon: ListTodo, description: "Tarefas da equipa." },
      { label: "Utilizadores", href: "/users", icon: Users, description: "Quem tem acesso à plataforma e a que secções." },
    ],
  },
];

export const allNavItems = navigation.flatMap((g) => g.items);

export function findNavItem(slug: string) {
  return allNavItems.find((item) => item.href === `/${slug}`);
}
