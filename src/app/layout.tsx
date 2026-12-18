import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = { title: { default: "LACC IT Support", template: "%s | LACC IT Support" }, description: "Internal technology support for Latin American Community Center employees.", icons: { icon: "/lacc-logo.ico", shortcut: "/lacc-logo.ico" }, robots: { index: false, follow: false } };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col"><TooltipProvider>{children}</TooltipProvider></body>
    </html>
  );
}
