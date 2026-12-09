# FirstView Analytics (app Shopify, só leitura)

App embebida no admin da Shopify que mostra os números da loja num só ecrã:

- Revenue (vendas totais), vendas líquidas, encomendas, AOV
- Sessões, CVR, taxa de add to cart e de chegada ao checkout
- Descontos e reembolsos/devoluções
- Revenue diária (gráfico) e tabela por dia
- Top 10 produtos por revenue
- Períodos: hoje, ontem, 7/30/90 dias, este mês, mês passado, sempre comparados com o período anterior

## Só leitura

A app **nunca altera nada** na loja:

1. Só pede permissões de leitura: `read_reports`, `read_orders`, `read_products` (ver `shopify.app.toml`). Sem permissões `write_*`, a Shopify recusa qualquer alteração.
2. Todas as chamadas passam por `readOnlyGraphql` (`app/lib/analytics.server.ts`), que bloqueia qualquer `mutation` antes de sair da app.

Os dados vêm do [ShopifyQL](https://shopify.dev/docs/apps/build/shopifyql/graphql-admin-api) (o mesmo motor do Analytics da Shopify), por isso os valores devem bater com os relatórios do admin.

## Como pôr a funcionar

Requer Node.js 22.12 ou superior.

1. Cria uma conta de programador em [dev.shopify.com](https://dev.shopify.com) com o mesmo email da organização das tuas lojas.
2. No **Dev Dashboard**, cria uma app nova chamada "FirstView Analytics".
3. Em **Protected customer data**, pede acesso (a Shopify exige-o para `read_reports`). A Shopify avisa que a aprovação pode demorar, por isso convém pedir logo.
4. Na tua máquina:
   ```bash
   cd shopify-app
   npm install
   npm run config:link   # escolhe a app criada no passo 2
   npm run dev           # abre um túnel e instala a app na loja de testes que escolheres
   ```
5. Abre a app no admin da loja: aparece em **Apps → FirstView Analytics**.

### Instalar nas lojas a sério

Para ficar ligada 24/7 (sem o teu computador ligado), a app tem de estar alojada num servidor. Opções simples: Fly.io, Render ou Railway (correm `npm run build` + `npm run start`). Depois:

```bash
npm run deploy   # envia a configuração (permissões, URLs) para a Shopify
```

E no Dev Dashboard escolhe **distribuição personalizada** (custom distribution) e gera um link de instalação para cada loja.

Em produção, troca a base de dados das sessões de SQLite para Postgres (por exemplo o Supabase que o FirstView já usa): em `prisma/schema.prisma` muda `provider` para `postgresql` e `url` para `env("DATABASE_URL")`.

## Estrutura

| Ficheiro | O que faz |
|---|---|
| `app/routes/app._index.tsx` | Página principal (indicadores, gráfico, tabelas) |
| `app/lib/analytics.server.ts` | Consultas ShopifyQL e cálculo das métricas |
| `app/lib/periods.ts` | Períodos e datas no fuso horário da loja |
| `shopify.app.toml` | Configuração e permissões da app |

## Definições das métricas

- **Revenue** = `total_sales` da Shopify (vendas líquidas + portes + impostos).
- **AOV** = `average_order_value` da Shopify.
- **CVR** = sessões que terminaram o checkout ÷ sessões (só visitantes humanos).
- **Add to cart** = sessões com produto no carrinho ÷ sessões.
