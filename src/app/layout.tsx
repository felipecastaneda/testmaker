import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { UpdateBanner } from "@/components/app/UpdateBanner";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { CoursesProvider } from "@/hooks/use-courses";

// Inter is bundled with the app (variable font, latin incl. accents and ñ), so builds never
// depend on downloading it from Google Fonts (that download failed App Hosting builds twice).
const inter = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "TestMaker - Professional AI Test Generation",
  description: "Create high-quality multiple-choice exams from documents instantly using AI.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="font-body antialiased bg-background text-foreground min-h-screen">
        <AuthProvider>
          <CoursesProvider>
            {children}
            <Toaster />
            <UpdateBanner />
          </CoursesProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
