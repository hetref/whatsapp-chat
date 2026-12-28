import 'dotenv/config';
import { prisma } from '@repo/db';
import { processPendingPushReceipts } from '../services/push.service.js';

async function main() {
    try {
        const summary = await processPendingPushReceipts();
        console.log('[Push Receipts Worker]', JSON.stringify(summary));
    } finally {
        await prisma.$disconnect();
    }
}

main().catch((error) => {
    console.error('[Push Receipts Worker] Fatal error:', error);
    process.exit(1);
});
