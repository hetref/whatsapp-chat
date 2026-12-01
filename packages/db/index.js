import prismaClientPkg from '@prisma/client';

const {
    PrismaClient,
    Prisma,
    $Enums,
    PlanTier,
    MessageStatus,
    SubscriptionStatus,
    PaymentStatus,
    WhatsAppFlowStatus,
} = prismaClientPkg;

const globalForPrisma = globalThis;

export const prisma = globalForPrisma.__repoPrisma ?? new PrismaClient({
    log: ['warn', 'error'],
});

if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.__repoPrisma = prisma;
}

export {
    PrismaClient,
    Prisma,
    $Enums,
    PlanTier,
    MessageStatus,
    SubscriptionStatus,
    PaymentStatus,
    WhatsAppFlowStatus,
};
export default prisma;
