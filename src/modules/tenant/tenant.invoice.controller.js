const prisma = require('../../config/prisma');

// GET /api/tenant/invoices
exports.getInvoices = async (req, res) => {
    try {
        const userId = req.user.id;

        const invoices = await prisma.invoice.findMany({
            where: {
                tenantId: userId
            },
            orderBy: { createdAt: 'desc' },
            include: { unit: true }
        });

        const formatted = invoices.map(inv => {
            const s = inv.status.toLowerCase();
            let statusDisplay = 'Due';
            if (s === 'paid') statusDisplay = 'Paid';
            else if (s === 'overdue') statusDisplay = 'Due'; // Keep it simple for tenant

            return {
                id: inv.id,
                dbId: inv.id, // Keep for compatibility
                invoiceNo: inv.invoiceNo,
                month: inv.month,
                // Return amount as string for frontend parsing (remove $ and formatting)
                amount: inv.amount.toString(),
                rent: inv.rent.toString(),
                serviceFees: inv.serviceFees ? inv.serviceFees.toString() : '0',
                status: statusDisplay,
                // Return raw dates for frontend formatting
                dueDate: inv.dueDate,
                createdAt: inv.createdAt,
                // Derived date for legacy support if needed, but frontend uses dueDate
                date: inv.dueDate ? new Date(inv.dueDate).toISOString().split('T')[0] : inv.createdAt.toISOString().split('T')[0],
                unit: inv.unit ? inv.unit.name : 'N/A'
            };
        });

        res.json(formatted);
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Server error' });
    }
};
