const prisma = require('../config/prisma');
const paymentProvider = require('../providers/PaymentProvider');
const accountingService = require('./AccountingService');
const reminderService = require('./PaymentReminderService');

/**
 * Payment Service
 * Handles payment orchestration, validation, and idempotency.
 */
class PaymentService {
    async collectPayment(userId, invoiceId, idempotencyKey) {
        // 1. Fetch Invoice from DB
        const invoice = await prisma.invoice.findUnique({
            where: { id: parseInt(invoiceId) },
            include: {
                tenant: true,
                unit: {
                    include: {
                        property: true
                    }
                }
            }
        });

        if (!invoice) throw new Error('Invoice not found');
        if (invoice.tenantId !== userId) throw new Error('Unauthorized');
        if (invoice.status === 'paid') throw new Error('Invoice already paid');

        // 2. Check Idempotency
        const existingTx = await prisma.transaction.findUnique({
            where: { idempotencyKey }
        });
        if (existingTx) return { success: true, message: 'Duplicate request handled', transactionId: existingTx.id };

        // 3. Calculate Fees
        // Use Service Fees from Invoice instead of hardcoded Platform Fee
        const rentAmount = parseFloat(invoice.rent);
        const serviceFees = parseFloat(invoice.serviceFees) || 0;
        // Total Amount is Rent + Service Fees
        const totalAmount = rentAmount + serviceFees;

        // Platform takes the Service Fee
        const platformFee = serviceFees;

        // 4. Process Charge with External Provider
        const paymentResult = await paymentProvider.charge(totalAmount, 'USD');

        if (!paymentResult.success) {
            throw new Error('Payment gateway rejected transaction');
        }

        // 5. Transfer funds (Stripe Connect logic)
        // Route Rent Amount to Landlord. Platform takes Service Fees.
        const landlordAccountId = invoice.unit?.property?.ownerId ? `OWNER-${invoice.unit.property.ownerId}` : 'PLATFORM_RESERVE';
        // landlordAmount is rentAmount
        await paymentProvider.transfer(totalAmount, rentAmount, platformFee, landlordAccountId);

        // 6. Record in Ledger and Update Invoice (Atomic)
        const result = await accountingService.processInvoicePayment(invoice.id, {
            method: paymentResult.provider,
            idempotencyKey: idempotencyKey,
            gatewayTxId: paymentResult.transactionId,
            amountPaid: totalAmount,
            rentCovered: rentAmount,
            serviceFee: serviceFees,
            feeTaken: 0 // External Gateway Fee (if any) separate from Service Fee
        });

        // 7. Notify Landlord (Async)
        reminderService.notifyLandlordPayment(invoice.id, totalAmount, invoice.tenant?.name || 'Tenant');

        return {
            success: true,
            invoiceId: result.id,
            transactionId: paymentResult.transactionId,
            receiptData: {
                rent: rentAmount,
                serviceFees: serviceFees,
                platformFee: platformFee, // Should be 0
                total: totalAmount
            }
        };
    }
}

module.exports = new PaymentService();
