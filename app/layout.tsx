import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import "flag-icons/css/flag-icons.min.css";
import "./globals.css";
import "./ui/ui.css";
import "./agent-playground.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${protocol}://${host}`;
  const title = "RelayDesk | GeekMT 私有消息工作台";
  const description = "由 GeekMT 运营、仅供获授权团队成员使用的私有消息工作台。RelayDesk 与 Meta 或 WhatsApp 无隶属、赞助或背书关系。";
  return {
    title,
    description,
    icons: { icon: [{ url: "/relaydesk-icon-32.png", sizes: "32x32", type: "image/png" }, { url: "/relaydesk-icon-192.png", sizes: "192x192", type: "image/png" }], shortcut: "/relaydesk-icon-32.png", apple: "/relaydesk-icon-180.png" },
    robots: { index: false, follow: false, noarchive: true },
    referrer: "no-referrer",
    openGraph: { title, description, type: "website", images: [{ url: `${origin}/og.png`, width: 1200, height: 630, alt: "RelayDesk by GeekMT private messaging workspace" }] },
    twitter: { card: "summary_large_image", title, description, images: [`${origin}/og.png`] },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
