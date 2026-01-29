const prisma = require('../../config/prisma');

// GET /api/owner/dashboard/stats
exports.getOwnerDashboardStats = async (req, res) => {
    try {
        const ownerId = req.user.id; // From Auth Middleware

        // 1. Properties Owned
        const propertyCount = await prisma.property.count({ where: { ownerId } });

        // 2. Units in those properties
        const properties = await prisma.property.findMany({
            where: { ownerId },
            include: { units: true }
        });
        const propertyIds = properties.map(p => p.id);
        const unitCount = await prisma.unit.count({ where: { propertyId: { in: propertyIds } } });

        // 3. Occupancy
        const occupiedCount = await prisma.unit.count({
            where: {
                propertyId: { in: propertyIds },
                status: 'Occupied'
            }
        });
        const vacantCount = unitCount - occupiedCount;

        // 4. Actual Revenue (Paid Invoices - RENT ONLY)
        const revenueAgg = await prisma.invoice.aggregate({
            where: {
                unit: { propertyId: { in: propertyIds } },
                status: 'paid'
            },
            _sum: { rent: true }
        });
        const monthlyRevenue = revenueAgg._sum.rent || 0;

        // 5. Outstanding Dues (RENT ONLY)
        // Sum of all unpaid invoices for these properties
        const duesAgg = await prisma.invoice.aggregate({
            where: {
                unit: { propertyId: { in: propertyIds } },
                status: { not: 'paid' }
            },
            _sum: { rent: true }
        });
        const outstandingDues = duesAgg._sum.rent || 0;


        // 6. Insurance Expiry (Next 30 days)
        const thirtyDaysFromNow = new Date();
        thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

        const insuranceExpiryCount = await prisma.insurance.count({
            where: {
                userId: ownerId,
                endDate: {
                    gte: new Date(),
                    lte: thirtyDaysFromNow
                }
            }
        });

        res.json({
            propertyCount,
            unitCount,
            occupancy: { occupied: occupiedCount, vacant: vacantCount },
            monthlyRevenue: parseFloat(monthlyRevenue),
            outstandingDues: parseFloat(outstandingDues),
            insuranceExpiryCount,
            recentActivity: ["Rent payment received", "Maintenance request resolved"] // Placeholder for now
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
};

// GET /api/owner/properties
exports.getOwnerProperties = async (req, res) => {
    try {
        const ownerId = req.user.id;
        const properties = await prisma.property.findMany({
            where: { ownerId },
            include: {
                units: {
                    include: {
                        invoices: {
                            where: { status: 'paid' }
                        }
                    }
                }
            }
        });

        const formatted = properties.map(p => {
            const totalUnits = p.units.length;
            const occupiedCount = p.units.filter(u => u.status === 'Occupied').length;
            const occupancyRate = totalUnits > 0 ? Math.round((occupiedCount / totalUnits) * 100) : 0;

            // Calculate total revenue for this property from paid invoices (RENT ONLY)
            const revenue = p.units.reduce((sum, u) => {
                const unitRevenue = u.invoices.reduce((uSum, inv) => uSum + parseFloat(inv.rent), 0);
                return sum + unitRevenue;
            }, 0);

            return {
                id: p.id,
                name: p.name,
                address: p.address || 'N/A',
                units: totalUnits,
                occupancy: occupancyRate,
                revenue: revenue,
                status: p.status,
                image: p.imageUrl || `https://images.unsplash.com/photo-1560518883-ce09059eeffa?w=400&h=250&fit=crop`
            };
        });

        res.json(formatted);
    } catch (error) {
        console.error('Error fetching owner properties:', error);
        res.status(500).json({ message: 'Error' });
    }
};

// GET /api/owner/financials
exports.getOwnerFinancials = async (req, res) => {
    try {
        const ownerId = req.user.id;
        const now = new Date();
        const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

        // Find properties for this owner
        const properties = await prisma.property.findMany({ where: { ownerId } });
        const propertyIds = properties.map(p => p.id);

        // MTD Revenue (Paid in current month - RENT ONLY)
        const mtdRevenueAgg = await prisma.invoice.aggregate({
            where: {
                unit: { propertyId: { in: propertyIds } },
                status: 'paid',
                paidAt: { gte: firstDayOfMonth }
            },
            _sum: { rent: true }
        });
        const mtdRevenue = parseFloat(mtdRevenueAgg._sum.rent || 0);

        // Outstanding Dues (Total unpaid for current owner's properties - RENT ONLY)
        const duesAgg = await prisma.invoice.aggregate({
            where: {
                unit: { propertyId: { in: propertyIds } },
                status: { not: 'paid' }
            },
            _sum: { rent: true }
        });
        const outstandingDues = parseFloat(duesAgg._sum.rent || 0);

        // Find recent transactions
        const invoices = await prisma.invoice.findMany({
            where: {
                unit: { propertyId: { in: propertyIds } }
            },
            include: { unit: { include: { property: true } } },
            orderBy: { createdAt: 'desc' },
            take: 50
        });

        const transactions = invoices.map(inv => ({
            id: `INV-${inv.id}`,
            property: inv.unit.property.name,
            date: inv.paidAt ? inv.paidAt.toISOString().split('T')[0] : inv.createdAt.toISOString().split('T')[0],
            type: 'Rent Payment',
            amount: parseFloat(inv.rent), // RENT ONLY
            status: inv.status.charAt(0).toUpperCase() + inv.status.slice(1)
        }));

        res.json({
            mtdRevenue,
            outstandingDues,
            transactions
        });

    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Server error' });
    }
};


// GET /api/owner/dashboard/financial-pulse
exports.getOwnerFinancialPulse = async (req, res) => {
    try {
        const ownerId = req.user.id;

        // Get properties for this owner
        const properties = await prisma.property.findMany({ where: { ownerId }, include: { units: true } });
        const propertyIds = properties.map(p => p.id);

        const financialPulse = [];
        const today = new Date();

        for (let i = 0; i < 6; i++) {
            const date = new Date(today.getFullYear(), today.getMonth() - i, 1);
            const monthStr = date.toLocaleString('default', { month: 'short', year: 'numeric' });

            const monthStart = new Date(date.getFullYear(), date.getMonth(), 1);
            const monthEnd = new Date(date.getFullYear(), date.getMonth() + 1, 0);

            // Fetch Invoices for this month
            const monthlyInvoices = await prisma.invoice.findMany({
                where: {
                    unit: { propertyId: { in: propertyIds } },
                    createdAt: {
                        gte: monthStart,
                        lte: monthEnd
                    }
                }
            });

            let expected = 0;
            let collected = 0;
            let dues = 0;

            monthlyInvoices.forEach(inv => {
                const rent = parseFloat(inv.rent);
                expected += rent;
                if (inv.status === 'paid') {
                    collected += rent;
                } else {
                    dues += rent;
                }
            });

            financialPulse.push({
                month: monthStr,
                expected,
                collected,
                dues
            });
        }

        res.json(financialPulse);

    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Server error' });
    }
};

// GET /api/owner/reports
exports.getOwnerReports = async (req, res) => {
    const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const lastMonth = new Date();
    lastMonth.setMonth(lastMonth.getMonth() - 1);
    const lastMonthStr = lastMonth.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

    const reports = [
        {
            title: 'Monthly Performance Summary',
            description: 'Comprehensive view of revenue, occupancy, and expenses for the current month.',
            type: 'monthly_summary',
            lastGenerated: today
        },
        {
            title: 'Annual Financial Overview',
            description: 'Year-on-year growth, cumulative earnings, and portfolio valuation trends.',
            type: 'annual_overview',
            lastGenerated: today
        },
        {
            title: 'Occupancy & Vacancy Analysis',
            description: 'Unit-by-unit occupancy status and historical vacancy rates across all sites.',
            type: 'occupancy_stats',
            lastGenerated: today
        },
        {
            title: 'Tax Compliance Statement',
            description: 'Read-only tax summaries and deductible expense records for audit purposes.',
            type: 'tax_statement',
            lastGenerated: lastMonthStr
        },
    ];
    res.json(reports);
};
