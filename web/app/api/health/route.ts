import { getSql } from "@/lib/db";

export async function GET() {
  try {
    const sql = getSql();
    const rows = await sql`SELECT 1 AS ok`;
    return Response.json({ status: "ok", db: rows[0]?.ok === 1 });
  } catch (err) {
    return Response.json(
      {
        status: "error",
        db: false,
        error: err instanceof Error ? err.message : "Database error",
      },
      { status: 503 }
    );
  }
}
