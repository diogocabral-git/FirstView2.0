"use client";

import { useSearchParams } from "next/navigation";

const messages: Record<string, string> = {
  login: "Nome de utilizador ou password incorretos.",
  username: "O nome de utilizador deve ter 3 a 30 caracteres: letras minúsculas, números, ponto, hífen ou _.",
  password: "A password deve ter pelo menos 8 caracteres.",
  confirm: "As passwords não coincidem.",
  taken: "Esse nome de utilizador já existe. Escolhe outro.",
  "confirm-email": "A conta foi criada, mas o Supabase está a pedir confirmação por email. Desliga “Confirm email” no Supabase.",
  signup: "Não foi possível criar a conta. Tenta de novo.",
};

export function LoginError() {
  const error = useSearchParams().get("error");
  if (!error) return null;
  return <p className="text-sm text-red-400">{messages[error] ?? messages.signup}</p>;
}
