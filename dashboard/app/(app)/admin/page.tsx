import type { Metadata } from "next";
import { Badge } from "@/components/Badge";
import { Button } from "@/components/Button";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState, Panel } from "@/components/Panel";
import { getTenants } from "@/features/businesses/queries";
import { requireUser } from "@/lib/auth/current-user";
import { formatDateTime, formatPhone } from "@/lib/format";

export const metadata: Metadata = { title: "Businesses" };

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await requireUser("/admin");
  if (!user.isAdmin) return <PageHeader title="Administrators only">{user.email} cannot manage businesses.</PageHeader>;

  const [{ error }, tenants] = await Promise.all([searchParams, getTenants()]);

  return (
    <>
      <PageHeader title="Businesses">Each has its own Twilio number. Calls to a number that is not listed here are refused.</PageHeader>
      <div className="space-y-5">
        <Panel>
          {tenants.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-left">
                <thead className="border-b border-line text-small text-muted">
                  <tr>{["Name", "Number Sarah answers", "Added", "ID"].map((heading) => <th key={heading} className="px-4 py-2.5 font-medium sm:px-5">{heading}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {tenants.map((tenant) => (
                    <tr key={tenant.id}>
                      <td className="px-4 py-3 font-medium sm:px-5">
                        <span className="mr-2">{tenant.name}</span>
                        {tenant.id === user.tenantId ? <Badge>This dashboard</Badge> : null}
                      </td>
                      <td className="px-4 py-3 tabular-nums sm:px-5">{tenant.twilio_phone ? formatPhone(tenant.twilio_phone) : <span className="text-muted">None</span>}</td>
                      <td className="px-4 py-3 text-muted sm:px-5">{formatDateTime(tenant.created_at, "UTC")} UTC</td>
                      <td className="px-4 py-3 tabular-nums text-muted sm:px-5">{tenant.id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState>No businesses yet. Add the first one below.</EmptyState>}
        </Panel>

        <Panel title="Add a business">
          <form className="grid gap-4 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end sm:p-5" action="/api/admin/tenants" method="post">
            <div>
              <label htmlFor="name" className="mb-1.5 block font-medium">Business name</label>
              <input id="name" name="name" required className="input" />
            </div>
            <div>
              <label htmlFor="twilioPhone" className="mb-1.5 block font-medium">Twilio number</label>
              <input id="twilioPhone" name="twilioPhone" type="tel" placeholder="+15551234567" className="input" />
            </div>
            <Button type="submit" variant="primary">Add business</Button>
            {error ? <p role="alert" className="font-medium text-danger sm:col-span-3">{error}</p> : null}
            <p className="text-small text-muted sm:col-span-3">
              This dashboard shows one business, chosen by CLINIC_TENANT_ID. To manage another, run a second copy with its ID.
            </p>
          </form>
        </Panel>
      </div>
    </>
  );
}
