"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isValidUsername, normalizeUsername, usernameToEmail } from "@/lib/supabase/username";

export async function signIn(formData: FormData) {
  const username = normalizeUsername(String(formData.get("username") ?? ""));
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: usernameToEmail(username),
    password: String(formData.get("password") ?? ""),
  });
  if (error) redirect("/login?error=login");
  redirect("/dashboard");
}

export async function signUp(formData: FormData) {
  const username = normalizeUsername(String(formData.get("username") ?? ""));
  const password = String(formData.get("password") ?? "");
  if (!isValidUsername(username)) redirect("/login?mode=signup&error=username");
  if (password.length < 8) redirect("/login?mode=signup&error=password");
  if (password !== String(formData.get("confirm") ?? "")) redirect("/login?mode=signup&error=confirm");

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: usernameToEmail(username),
    password,
    options: { data: { username } },
  });
  if (error) redirect(`/login?mode=signup&error=${error.message.toLowerCase().includes("registered") ? "taken" : "signup"}`);
  if (!data.session) redirect("/login?mode=signup&error=confirm-email");
  await supabase.from("profiles").insert({ user_id: data.user!.id, username });
  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
