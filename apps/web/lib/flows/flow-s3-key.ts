import crypto from "node:crypto";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";

const clean = (val?: string | null): string =>
  String(val || "").replace(/^["']|["']$/g, "").trim();

const AWS_REGION = clean(process.env.AWS_REGION) || "ap-south-1";
const AWS_BUCKET_NAME = clean(process.env.AWS_BUCKET_NAME) || "wassupchat";
const AWS_ACCESS_KEY_ID = clean(process.env.AWS_ACCESS_KEY_ID);
const AWS_SECRET_ACCESS_KEY = clean(process.env.AWS_SECRET_ACCESS_KEY);

function getS3Client(): S3Client {
  return new S3Client({
    region: AWS_REGION,
    credentials:
      AWS_ACCESS_KEY_ID && AWS_SECRET_ACCESS_KEY
        ? {
            accessKeyId: AWS_ACCESS_KEY_ID,
            secretAccessKey: AWS_SECRET_ACCESS_KEY,
          }
        : undefined,
  });
}

function getEncryptionKey(): Buffer {
  const rawToken =
    clean(process.env.ENCRYPTION_TOKEN) ||
    clean(process.env.API_KEY_ENCRYPTION_SECRET) ||
    "lkoiweeroisdoierjhdfiuerkjsdfg54";
  return crypto.createHash("sha256").update(rawToken).digest();
}

/**
 * Encrypts a PEM key using AES-256-GCM with the environment encryption token.
 * Output format: `ivHex:tagHex:cipherHex`
 */
export function encryptKey(pemText: string, customToken?: string | null): string {
  if (!pemText || typeof pemText !== "string") {
    throw new Error("[FlowS3Key] Cannot encrypt empty or non-string key");
  }
  const key = customToken
    ? crypto.createHash("sha256").update(clean(customToken)).digest()
    : getEncryptionKey();

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(pemText.trim(), "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts an AES-256-GCM encrypted PEM key using the environment encryption token.
 */
export function decryptKey(encryptedPayload: string, customToken?: string | null): string {
  if (!encryptedPayload || typeof encryptedPayload !== "string") {
    throw new Error("[FlowS3Key] Cannot decrypt empty or non-string payload");
  }

  const trimmed = encryptedPayload.trim();
  if (trimmed.startsWith("-----BEGIN ")) {
    return trimmed;
  }

  const parts = trimmed.split(":");
  if (parts.length !== 3) {
    throw new Error("[FlowS3Key] Invalid encrypted key format; expected iv:tag:ciphertext");
  }

  const [ivHex, tagHex, dataHex] = parts;
  const key = customToken
    ? crypto.createHash("sha256").update(clean(customToken)).digest()
    : getEncryptionKey();

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));

  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]);
  return decrypted.toString("utf8");
}

/**
 * Generates a new 2048-bit RSA key pair for WhatsApp Flows.
 */
export function generateFlowKeyPair(): { privateKeyPem: string; publicKeyPem: string } {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: {
      type: "spki",
      format: "pem",
    },
    privateKeyEncoding: {
      type: "pkcs8",
      format: "pem",
    },
  });

  return {
    privateKeyPem: privateKey.trim(),
    publicKeyPem: publicKey.trim(),
  };
}

async function streamToString(stream: any): Promise<string> {
  if (typeof stream === "string") return stream;
  if (Buffer.isBuffer(stream)) return stream.toString("utf8");
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface UploadEncryptedFlowKeysParams {
  userId: string;
  flowId: string;
  privateKeyPem: string;
  publicKeyPem: string;
  metaFlowId?: string | null;
}

/**
 * Stores encrypted flow keys on AWS S3 under:
 * wassupchat/[user-id]/keys/[flow-id]/privay-key.pem  - Encrypted
 * wassupchat/[user-id]/keys/[flow-id]/public-key.pem  - Encrypted
 * (Also creates `private-key.pem` alias)
 */
export async function uploadEncryptedFlowKeysToS3({
  userId,
  flowId,
  privateKeyPem,
  publicKeyPem,
  metaFlowId,
}: UploadEncryptedFlowKeysParams): Promise<{
  bucket: string;
  privateKeyPath: string;
  publicKeyPath: string;
}> {
  if (!userId || !flowId) {
    throw new Error("[FlowS3Key] userId and flowId are required to upload keys");
  }
  if (!privateKeyPem || !publicKeyPem) {
    throw new Error("[FlowS3Key] privateKeyPem and publicKeyPem are required");
  }

  const s3 = getS3Client();
  const encryptedPrivateKey = encryptKey(privateKeyPem);
  const encryptedPublicKey = encryptKey(publicKeyPem);

  const uploadFile = async (s3Key: string, content: string) => {
    const cmd = new PutObjectCommand({
      Bucket: AWS_BUCKET_NAME,
      Key: s3Key,
      Body: content,
      ContentType: "text/plain",
      Metadata: {
        "user-id": String(userId),
        "flow-id": String(flowId),
        encryption: "aes-256-gcm",
        "created-at": new Date().toISOString(),
      },
    });
    await s3.send(cmd);
  };

  // Primary path under flowId:
  const primaryPrefix = `${userId}/keys/${flowId}`;
  await Promise.all([
    uploadFile(`${primaryPrefix}/privay-key.pem`, encryptedPrivateKey),
    uploadFile(`${primaryPrefix}/private-key.pem`, encryptedPrivateKey),
    uploadFile(`${primaryPrefix}/public-key.pem`, encryptedPublicKey),
  ]);

  // Mirror to metaFlowId if distinct
  if (metaFlowId && String(metaFlowId) !== String(flowId)) {
    const metaPrefix = `${userId}/keys/${metaFlowId}`;
    await Promise.all([
      uploadFile(`${metaPrefix}/privay-key.pem`, encryptedPrivateKey),
      uploadFile(`${metaPrefix}/private-key.pem`, encryptedPrivateKey),
      uploadFile(`${metaPrefix}/public-key.pem`, encryptedPublicKey),
    ]);
  }

  console.log(
    `[FlowS3Key] Uploaded encrypted keys to S3 for userId=${userId}, flowId=${flowId} (bucket=${AWS_BUCKET_NAME})`
  );

  return {
    bucket: AWS_BUCKET_NAME,
    privateKeyPath: `${primaryPrefix}/privay-key.pem`,
    publicKeyPath: `${primaryPrefix}/public-key.pem`,
  };
}

/**
 * Downloads and decrypts the private key for a flow from S3.
 */
export async function getDecryptedFlowPrivateKey({
  userId,
  flowId,
}: {
  userId: string;
  flowId: string;
}): Promise<string> {
  const s3 = getS3Client();
  let encryptedText: string | null = null;
  const pathsToTry = [
    `${userId}/keys/${flowId}/privay-key.pem`,
    `${userId}/keys/${flowId}/private-key.pem`,
  ];

  for (const s3Path of pathsToTry) {
    try {
      const res = await s3.send(
        new GetObjectCommand({
          Bucket: AWS_BUCKET_NAME,
          Key: s3Path,
        })
      );
      encryptedText = await streamToString(res.Body);
      if (encryptedText) break;
    } catch {
      // try next
    }
  }

  if (!encryptedText) {
    throw new Error(`[FlowS3Key] Private key not found on S3 for user ${userId}, flow ${flowId}`);
  }

  return decryptKey(encryptedText);
}

/**
 * Registers an original unencrypted 2048-bit RSA public key on Meta Cloud API
 * via POST https://graph.facebook.com/<apiVersion>/<phoneNumberId>/whatsapp_business_encryption
 */
export async function registerMetaPublicKey({
  accessToken,
  phoneNumberId,
  apiVersion = "v23.0",
  publicKeyPem,
}: {
  accessToken: string;
  phoneNumberId: string;
  apiVersion?: string;
  publicKeyPem: string;
}): Promise<unknown> {
  if (!accessToken || !phoneNumberId || !publicKeyPem) {
    throw new Error(
      "[FlowS3Key] accessToken, phoneNumberId, and publicKeyPem are required to register key with Meta"
    );
  }

  const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/whatsapp_business_encryption`;
  const params = new URLSearchParams();
  params.append("business_public_key", publicKeyPem.trim());

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
  });

  const body = await response.json();
  if (!response.ok || body.error) {
    const errorMsg = body?.error?.message || "Meta rejected the business public key";
    console.error("[FlowS3Key] Meta public key registration failed:", body);
    throw new Error(`[FlowS3Key] Meta public key registration failed: ${errorMsg}`);
  }

  console.log("[FlowS3Key] Registered public key with Meta on phone number:", phoneNumberId);
  return body;
}

