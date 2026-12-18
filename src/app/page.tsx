import { redirect } from "next/navigation";
import { isOperationalRole } from "@/lib/auth-helpers";
import { getServerSession } from "@/lib/session-cookie";

export default async function RootPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }
  if (session.participantType === "attendee") {
    redirect("/attendee");
  }
  if (session.membershipRole && isOperationalRole(session.membershipRole)) {
    redirect("/hr");
  }
  redirect("/member");
}
