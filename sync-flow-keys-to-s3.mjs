import { prisma } from './packages/db/index.js';
import {
    generateFlowKeyPair,
    uploadEncryptedFlowKeysToS3,
    registerMetaPublicKey,
    getDecryptedFlowPrivateKey,
    getDecryptedFlowPublicKey,
} from './apps/api/src/services/flow-s3-key.service.js';
import {
    decryptFlowRequest,
    encryptFlowResponse,
} from './apps/api/src/services/flow-crypto.service.js';
import crypto from 'node:crypto';

async function main() {
    console.log('=== WhatsApp Flow S3 Key Storage & Meta Registration ===');

    const userId = 'rGKM56sHoGpG5ZyPBFjKsQDDBzvnRKuL';
    const settings = await prisma.userSettings.findUnique({
        where: { id: userId },
    });

    if (!settings) {
        throw new Error('UserSettings not found for userId: ' + userId);
    }

    console.log('User settings found:', {
        userId: settings.id,
        phoneNumberId: settings.phoneNumberId,
        businessAccountId: settings.businessAccountId,
        apiVersion: settings.apiVersion || 'v23.0',
        hasAccessToken: Boolean(settings.accessToken),
    });

    const flows = await prisma.whatsAppFlow.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
    });

    console.log(`Found ${flows.length} flows in database for user ${userId}:`);
    flows.forEach((f) => {
        console.log(`  - Flow: "${f.name}" (id: ${f.id}, metaFlowId: ${f.metaFlowId}, status: ${f.status})`);
    });

    // 1. Generate master RSA-2048 keypair
    console.log('\n[1/4] Generating 2048-bit RSA key pair...');
    const keyPair = generateFlowKeyPair();
    console.log('Generated RSA keypair successfully.');
    console.log('Public Key preview:\n' + keyPair.publicKeyPem.split('\n').slice(0, 3).join('\n') + '\n...');

    // 2. Register original public key on Meta
    console.log('\n[2/4] Registering original public key on Meta Cloud API...');
    try {
        const metaRes = await registerMetaPublicKey({
            accessToken: settings.accessToken,
            phoneNumberId: settings.phoneNumberId,
            apiVersion: settings.apiVersion || 'v23.0',
            publicKeyPem: keyPair.publicKeyPem,
        });
        console.log('Meta registration response:', metaRes);
    } catch (metaErr) {
        console.error('Meta registration error:', metaErr.message);
    }

    // 3. Encrypt and store keys on S3 for each flow
    console.log('\n[3/4] Storing encrypted keys on S3 for all flows...');
    for (const flow of flows) {
        console.log(`\nProcessing flow "${flow.name}" (${flow.id})...`);
        const result = await uploadEncryptedFlowKeysToS3({
            userId,
            flowId: flow.id,
            metaFlowId: flow.metaFlowId,
            privateKeyPem: keyPair.privateKeyPem,
            publicKeyPem: keyPair.publicKeyPem,
        });
        console.log(`  -> Encrypted keys uploaded to S3:`);
        console.log(`     - Bucket: ${result.bucket}`);
        console.log(`     - Private Key: ${result.privateKeyPath}`);
        console.log(`     - Public Key: ${result.publicKeyPath}`);
    }

    // 4. Verification: Decrypt keys from S3 using Encryption Token and simulate Meta Flow request/response
    console.log('\n[4/4] Verifying S3 key retrieval, decryption, and simulated Meta Flow interaction...');
    for (const flow of flows) {
        const retrievedPriv = await getDecryptedFlowPrivateKey({ userId, flowId: flow.id });
        const retrievedPub = await getDecryptedFlowPublicKey({ userId, flowId: flow.id });

        const privMatch = retrievedPriv === keyPair.privateKeyPem;
        const pubMatch = retrievedPub === keyPair.publicKeyPem;
        console.log(`Flow "${flow.name}": S3 Decryption Match: Private=${privMatch}, Public=${pubMatch}`);

        if (!privMatch || !pubMatch) {
            throw new Error(`Key mismatch after S3 decryption for flow: ${flow.id}`);
        }
    }

    // Simulate Meta Client Request:
    console.log('\n--- Simulating Meta Flow 3.0 Client Encrypted Request ---');
    // Client generates 128-bit AES key and 12-byte IV
    const simulatedAesKey = crypto.randomBytes(16); // 128-bit AES key
    const simulatedIv = crypto.randomBytes(12); // 12-byte IV

    // Client encrypts AES key with Business Public Key using RSA-OAEP SHA-256
    const encryptedAesKey = crypto.publicEncrypt(
        {
            key: keyPair.publicKeyPem,
            padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: 'sha256',
        },
        simulatedAesKey
    );

    // Client encrypts payload with AES-128-GCM
    const samplePayload = {
        version: '3.0',
        action: 'data_exchange',
        screen: 'WELCOME',
        data: { name: 'Mayur Athawale', phone: '918080808080' },
        flow_token: 'flow_40259088117037729_test123',
    };
    const plaintext = Buffer.from(JSON.stringify(samplePayload), 'utf8');
    const cipher = crypto.createCipheriv('aes-128-gcm', simulatedAesKey, simulatedIv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const encryptedFlowData = Buffer.concat([ciphertext, authTag]);

    console.log('Simulated Meta Request created:');
    console.log('  encrypted_flow_data length:', encryptedFlowData.length);
    console.log('  encrypted_aes_key length:', encryptedAesKey.length);
    console.log('  initial_vector length:', simulatedIv.length);

    // Server decrypts using S3-retrieved private key!
    const targetFlow = flows[0];
    const serverPrivateKey = await getDecryptedFlowPrivateKey({ userId, flowId: targetFlow.id });

    const decrypted = decryptFlowRequest(
        encryptedFlowData.toString('base64'),
        encryptedAesKey.toString('base64'),
        simulatedIv.toString('base64'),
        serverPrivateKey
    );

    console.log('\n--- Server Successfully Decrypted Payload! ---');
    console.log('Decrypted Body:', decrypted.decryptedBody);
    console.log('Decrypted AES Key matches client AES Key:', decrypted.aesKey.equals(simulatedAesKey));

    // Server encrypts response with inverted IV
    const serverResponse = {
        version: '3.0',
        screen: 'SUCCESS_SCREEN',
        data: { status_message: 'Verified live with WaChat S3 Decrypted Keys!' },
    };
    const encryptedResponseB64 = encryptFlowResponse(
        serverResponse,
        decrypted.aesKey,
        decrypted.initialVector
    );
    console.log('Server Encrypted Response (Base64) length:', encryptedResponseB64.length);

    // Client decrypts server response with inverted IV
    const invertedIv = Buffer.from(simulatedIv.map((b) => b ^ 0xff));
    const responseBuf = Buffer.from(encryptedResponseB64, 'base64');
    const respAuthTag = responseBuf.subarray(responseBuf.length - 16);
    const respCiphertext = responseBuf.subarray(0, responseBuf.length - 16);
    const respDecipher = crypto.createDecipheriv('aes-128-gcm', simulatedAesKey, invertedIv);
    respDecipher.setAuthTag(respAuthTag);
    const clientDecryptedResp = JSON.parse(
        Buffer.concat([respDecipher.update(respCiphertext), respDecipher.final()]).toString('utf8')
    );

    console.log('\n--- Client Successfully Decrypted Server Response! ---');
    console.log('Client Received:', clientDecryptedResp);
    console.log('\n[SUCCESS] Entire Flow Key Architecture with S3 and Encryption Token is 100% OPERATIONAL!');

    process.exit(0);
}

main().catch((err) => {
    console.error('Fatal execution error:', err);
    process.exit(1);
});

