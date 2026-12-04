import { supabase } from "@/integrations/supabase/client";
import { openDownloadUrl } from "@/lib/native";

export const detectPlatform = (): string => {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/windows/i.test(ua)) return "windows";
  if (/mac os/i.test(ua)) return "mac";
  if (/linux/i.test(ua)) return "linux";
  return "other";
};

/**
 * Signed-in accounts with active paid access (or admins) can download the APK.
 * Unpaid accounts are sent to the payment page. The apk-download function
 * checks the session, logs the download and returns a short-lived link.
 */
export const apkSignInDestination = (currentPath: string) =>
  `/signin?next=${encodeURIComponent(currentPath)}`;

export async function downloadApk(): Promise<boolean> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      window.location.assign(apkSignInDestination(currentPath));
      return false;
    }
    const { data, error } = await supabase.functions.invoke("apk-download", {
      body: { platform: detectPlatform() },
    });
    if ((error as { context?: Response } | null)?.context?.status === 403) {
      window.location.assign("/payment");
      return false;
    }
    if (error || !data?.url) return false;
    await openDownloadUrl(data.url);
    return true;
  } catch {
    return false;
  }
}
