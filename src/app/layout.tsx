import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { ToastProvider } from "@/components/ui/toast";
import { APP_NAME } from "@/lib/utils";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

const siteUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
const description =
  "AI chatbot trained on your business documents, automatic lead capture and WhatsApp & email follow-ups — built for small and medium businesses in India.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: `${APP_NAME} — AI business automation for Indian SMBs`, template: `%s · ${APP_NAME}` },
  description,
  applicationName: APP_NAME,
  keywords: ["AI chatbot", "lead management", "CRM India", "WhatsApp automation", "small business software", "RAG chatbot"],
  openGraph: {
    type: "website",
    siteName: APP_NAME,
    title: `${APP_NAME} — AI business automation`,
    description,
    url: siteUrl,
    locale: "en_IN",
  },
  twitter: { card: "summary_large_image", title: APP_NAME, description },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#4f46e5",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-IN" className={`${geistSans.variable} ${geistMono.variable} h-full`}>
      <body className="min-h-full font-sans">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
