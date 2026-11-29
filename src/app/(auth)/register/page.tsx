import type { Metadata } from "next";
import { RegisterForm } from "./register-form";

export const metadata: Metadata = { title: "Create your account" };

export default function RegisterPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Start your 14-day free trial</h1>
      <p className="mt-1 text-sm text-slate-500">No credit card required. Set up your AI assistant in minutes.</p>
      <div className="mt-6">
        <RegisterForm />
      </div>
    </>
  );
}
