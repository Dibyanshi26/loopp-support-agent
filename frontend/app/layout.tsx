import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
});

export const metadata: Metadata = {
  title: "Nimbus Cloud Support",
  description: "Nimbus Cloud customer support agent",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`dark ${jakarta.variable}`}>
      <body className="bg-canvas text-ink antialiased overflow-x-hidden">{children}</body>
    </html>
  );
}
