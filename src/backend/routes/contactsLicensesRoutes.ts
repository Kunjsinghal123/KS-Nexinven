import { Router } from 'express';
import { z } from 'zod';
import { Contact, Customer, License, Supplier } from '../models';
import { AuthenticatedRequest, requireAuth, requirePermission } from '../middleware/auth';
import { dec128ToNumber, paiseToDec128 } from '../utils/decimal';
import { toPaise } from '../../shared/decimal';

export const contactsLicensesRouter = Router();

contactsLicensesRouter.get('/customers', requireAuth, requirePermission('contacts:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const customers = await Customer.find({ companyId: req.auth!.companyId, isDeleted: false })
      .sort({ createdAt: -1 })
      .lean();
    res.json({
      customers: customers.map((c) => ({
        ...c,
        _id: String(c._id),
        creditLimit: dec128ToNumber(c.creditLimit),
        outstandingBalance: dec128ToNumber(c.outstandingBalance),
      })),
    });
  } catch (err) {
    next(err);
  }
});

contactsLicensesRouter.post('/customers', requireAuth, requirePermission('contacts:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        name: z.string().min(2),
        phone: z.string().optional().default(''),
        email: z.string().optional().default(''),
        gstin: z.string().optional().default(''),
        stateCode: z.string().optional().default('27'),
        address: z.string().optional().default(''),
        creditLimit: z.number().min(0).optional().default(0),
      })
      .parse(req.body);

    const created = await Customer.create({
      companyId: req.auth!.companyId,
      ...input,
      creditLimit: paiseToDec128(toPaise(input.creditLimit)),
    });
    res.status(201).json({
      customer: {
        ...created.toObject(),
        creditLimit: dec128ToNumber(created.creditLimit),
        outstandingBalance: 0,
      },
    });
  } catch (err) {
    next(err);
  }
});

contactsLicensesRouter.get('/suppliers', requireAuth, requirePermission('contacts:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const suppliers = await Supplier.find({ companyId: req.auth!.companyId, isDeleted: false })
      .sort({ createdAt: -1 })
      .lean();
    res.json({
      suppliers: suppliers.map((s) => ({
        ...s,
        _id: String(s._id),
        outstandingBalance: dec128ToNumber(s.outstandingBalance),
      })),
    });
  } catch (err) {
    next(err);
  }
});

contactsLicensesRouter.post('/suppliers', requireAuth, requirePermission('contacts:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        name: z.string().min(2),
        phone: z.string().optional().default(''),
        email: z.string().optional().default(''),
        gstin: z.string().optional().default(''),
        stateCode: z.string().optional().default('27'),
        address: z.string().optional().default(''),
      })
      .parse(req.body);

    const created = await Supplier.create({
      companyId: req.auth!.companyId,
      ...input,
    });
    res.status(201).json({ supplier: { ...created.toObject(), outstandingBalance: 0 } });
  } catch (err) {
    next(err);
  }
});

// Master Contact Book (enforces private contact RBAC & ownerUserId isolation)
contactsLicensesRouter.get('/book', requireAuth, requirePermission('contacts:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const canSeePrivate = req.auth!.permissions.includes('contacts:private');
    const filter: Record<string, unknown> = {
      companyId: req.auth!.companyId,
      isDeleted: false,
    };

    if (!canSeePrivate) {
      filter.isPrivate = false;
    } else if (req.auth!.role !== 'OWNER') {
      filter.$or = [{ isPrivate: false }, { isPrivate: true, ownerUserId: req.auth!.userId }];
    }

    const contacts = await Contact.find(filter).sort({ createdAt: -1 }).lean();
    res.json({ contacts, canAccessPrivate: canSeePrivate });
  } catch (err) {
    next(err);
  }
});

contactsLicensesRouter.post('/book', requireAuth, requirePermission('contacts:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        name: z.string().min(2),
        companyName: z.string().optional().default(''),
        category: z.enum(['CUSTOMER', 'SUPPLIER', 'VENDOR', 'BUSINESS_PARTNER', 'PRIVATE']).default('BUSINESS_PARTNER'),
        isPrivate: z.boolean().default(false),
        phones: z.array(z.string()).default([]),
        emails: z.array(z.string()).default([]),
        gstin: z.string().optional().default(''),
        address: z.string().optional().default(''),
        notes: z.string().optional().default(''),
      })
      .parse(req.body);

    if (input.isPrivate && !req.auth!.permissions.includes('contacts:private')) {
      res.status(403).json({ error: 'Permission denied for private contact book' });
      return;
    }

    const contact = await Contact.create({
      companyId: req.auth!.companyId,
      ownerUserId: req.auth!.userId,
      ...input,
    });
    res.status(201).json({ contact });
  } catch (err) {
    next(err);
  }
});

contactsLicensesRouter.delete('/book/:id', requireAuth, requirePermission('contacts:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const c = await Contact.findOne({ _id: req.params.id, companyId: req.auth!.companyId });
    if (!c) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    if (c.isPrivate && String(c.ownerUserId) !== req.auth!.userId && req.auth!.role !== 'OWNER') {
      res.status(403).json({ error: 'Private contact access denied' });
      return;
    }
    c.isDeleted = true;
    await c.save();
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// Licenses & Registrations
contactsLicensesRouter.get('/licenses', requireAuth, requirePermission('licenses:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const licenses = await License.find({ companyId: req.auth!.companyId }).sort({ expiryDate: 1 }).lean();
    const now = new Date();
    const enriched = licenses.map((l) => {
      let computedStatus = l.status;
      if (l.expiryDate) {
        const diffDays = Math.ceil((new Date(l.expiryDate).getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        if (diffDays < 0) computedStatus = 'EXPIRED';
        else if (diffDays <= (l.reminderDaysBefore || 30)) computedStatus = 'EXPIRING_SOON';
        else computedStatus = 'ACTIVE';
      }
      return {
        ...l,
        _id: String(l._id),
        status: computedStatus,
        documentBase64: undefined, // omit heavy binary in list view; provide download endpoint
        hasDocument: Boolean(l.documentBase64),
      };
    });
    res.json({ licenses: enriched });
  } catch (err) {
    next(err);
  }
});

contactsLicensesRouter.post('/licenses', requireAuth, requirePermission('licenses:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        licenseType: z.enum(['GST_REGISTRATION', 'PAN_CARD', 'TRADE_LICENSE', 'FSSAI', 'SHOP_ESTABLISHMENT', 'UDYAM_MSME', 'OTHER']),
        title: z.string().min(2),
        registrationNumber: z.string().min(2),
        issuingAuthority: z.string().optional().default(''),
        issueDate: z.string(),
        expiryDate: z.string().optional().nullable(),
        reminderDaysBefore: z.number().optional().default(30),
        documentName: z.string().optional().default(''),
        documentMime: z.string().optional().default(''),
        documentBase64: z.string().max(2_500_000).optional().default(''),
      })
      .parse(req.body);

    const license = await License.create({
      companyId: req.auth!.companyId,
      branchId: req.auth!.branchId,
      ...input,
      issueDate: new Date(input.issueDate),
      expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
      history: [{ note: 'Registered in Compliance Vault', updatedBy: req.auth!.email }],
    });
    res.status(201).json({ license: { ...license.toObject(), documentBase64: undefined, hasDocument: Boolean(input.documentBase64) } });
  } catch (err) {
    next(err);
  }
});

contactsLicensesRouter.get('/licenses/:id/document', requireAuth, requirePermission('licenses:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const lic = await License.findOne({ _id: req.params.id, companyId: req.auth!.companyId }).lean();
    if (!lic || !lic.documentBase64) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    const buf = Buffer.from(lic.documentBase64, 'base64');
    res.setHeader('Content-Type', lic.documentMime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${lic.documentName || 'license-doc'}"`);
    res.send(buf);
  } catch (err) {
    next(err);
  }
});
