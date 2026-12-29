// Dedicated long-lived worker for deployments where the HTTP runtime is ephemeral.
import 'dotenv/config';
import { campaignTick } from '../services/campaign-dispatcher.service.js';
import { prisma } from '@repo/db';
import { setTimeout as sleep } from 'node:timers/promises';

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });
while (!stopping) {
    try {
        await campaignTick();
    } catch (error) {
        console.error('Campaign worker failed:', error.message);
    }
    if (!stopping) await sleep(1000);
}
await prisma.$disconnect();
