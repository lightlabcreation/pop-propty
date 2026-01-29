const prisma = require('../../config/prisma');

// GET /api/tenant/dashboard
exports.getDashboard = async (req, res) => {
    try {
        const userId = req.user.id;

        // 1. Get Tenant details with active lease
        const tenant = await prisma.user.findUnique({
            where: { id: userId },
            include: {
                leases: {
                    where: { status: 'Active' },
                    include: { unit: true }
                },
                insurances: true
            }
        });

        if (!tenant) return res.status(404).json({ message: 'Tenant not found' });

        const activeLease = tenant.leases[0];

        // 2. Real calculation for Dashboard

        // Open Tickets Count
        const openTicketsCount = await prisma.ticket.count({
            where: {
                userId,
                status: 'Open'
            }
        });
        const inProgressTicketsCount = await prisma.ticket.count({
            where: {
                userId,
                status: 'In Progress'
            }
        });

        // Rent Due Status
        let currentRent = 0;
        let dueStatus = 'No Dues';
        let serviceFee = 'Service Fee: $0.00';
        let subValue = 'All caught up';

        if (activeLease) {
            currentRent = parseFloat(activeLease.monthlyRent);

            // Find latest unpaid invoice
            const latestInvoice = await prisma.invoice.findFirst({
                where: {
                    tenantId: userId,
                    status: { not: 'paid' }
                },
                orderBy: { createdAt: 'desc' }
            });

            if (latestInvoice) {
                dueStatus = `$${parseFloat(latestInvoice.amount).toLocaleString()}`;
                serviceFee = `Service Fee: $${parseFloat(latestInvoice.serviceFees).toLocaleString()}`;
                subValue = latestInvoice.dueDate ? `Due in ${Math.ceil((new Date(latestInvoice.dueDate) - new Date()) / (1000 * 60 * 60 * 24))} days` : 'Due soon';
            }
        }

        // Insurance Status
        const latestInsurance = tenant.insurances[0];
        let insuranceStatus = 'Missing';
        let insuranceSub = 'No policy uploaded';
        const today = new Date();

        if (latestInsurance) {
            if (new Date(latestInsurance.endDate) < today) {
                insuranceStatus = 'Expired';
                insuranceSub = 'Insurance is overdue';
            } else {
                insuranceStatus = 'Compliant';
                const daysLeft = Math.ceil((new Date(latestInsurance.endDate) - today) / (1000 * 60 * 60 * 24));
                insuranceSub = `Expires in ${daysLeft} days`;
            }
        }

        // Notifications (Mocking for now, can be linked to a Notification model if added)
        const notifications = [
            { title: 'Rent due reminder', date: 'Jan 25', desc: 'Your rent for the month of February is due soon.', type: 'Warning' },
            { title: 'Rent paid confirmation', date: 'Jan 01', desc: 'Payment received for January 2026.', type: 'Info' }
        ];

        // Recent Activity (Tickets)
        const recentTickets = await prisma.ticket.findMany({
            where: { userId },
            take: 2,
            orderBy: { createdAt: 'desc' }
        });

        res.json({
            name: tenant.name,
            dashboardCards: [
                {
                    title: 'Current Rent',
                    value: dueStatus,
                    subValue: subValue,
                    serviceFee: serviceFee,
                    icon: 'CreditCard',
                    color: 'bg-blue-500',
                    path: '/tenant/invoices'
                },
                {
                    title: 'Lease Status',
                    value: activeLease ? 'Active' : 'No Lease',
                    subValue: activeLease ? `Expires ${new Date(activeLease.endDate).toLocaleDateString('default', { month: 'short', year: 'numeric' })}` : 'No active lease',
                    icon: 'FileText',
                    color: 'bg-emerald-500',
                    path: '/tenant/lease'
                },
                {
                    title: 'Maintenance',
                    value: `${openTicketsCount} Open`,
                    subValue: `${inProgressTicketsCount} In Progress`,
                    icon: 'Wrench',
                    color: 'bg-amber-500',
                    path: '/tenant/tickets'
                },
                {
                    title: 'Insurance',
                    value: insuranceStatus,
                    subValue: insuranceSub,
                    icon: 'ShieldCheck',
                    color: 'bg-purple-500',
                    path: '/tenant/insurance'
                }
            ],
            notifications,
            recentTickets: recentTickets.map(t => ({
                id: `T-${t.id}`,
                title: t.subject,
                status: t.status
            }))
        });

    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Server error' });
    }
};
