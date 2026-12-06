import { auth } from "@/lib/auth/server";
import { uploadsBucket } from "@/lib/storage";

export async function GET() {
  const { data: session } = await auth.getSession();
  if (!session?.user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const prefix = `${session.user.id}/`;
  const result = await uploadsBucket.list({ prefix });
  return Response.json({ items: result });
}

export async function POST(request: Request) {
  const { data: session } = await auth.getSession();
  if (!session?.user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const formData = await request.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "Missing file" }, { status: 400 });
  }

  const key = `${session.user.id}/${Date.now()}-${file.name}`;
  const buffer = Buffer.from(await file.arrayBuffer());
  await uploadsBucket.upload(key, buffer, {
    contentType: file.type || "application/octet-stream",
  });
  const url = await uploadsBucket.url(key, { expiresIn: 3600 });

  return Response.json({ key, size: file.size, url }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { data: session } = await auth.getSession();
  if (!session?.user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { key } = (await request.json()) as { key?: string };
  if (!key || !key.startsWith(`${session.user.id}/`)) {
    return Response.json({ error: "Invalid key" }, { status: 400 });
  }

  await uploadsBucket.delete(key);
  return Response.json({ deleted: key });
}
