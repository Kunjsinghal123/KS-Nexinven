import { Router } from 'express';
import { z } from 'zod';
import { ComplianceTask, LegalCase, ProfessionalClient } from '../models';
import { AuthenticatedRequest, requireAuth, requirePermission } from '../middleware/auth';
import { maskPan } from '../utils/crypto';
import { recordAuditLog } from '../services/accountingService';

export const professionalRouter = Router();

// ============================================================================
// CLIENT MANAGEMENT (Strictly companyId isolated)
// ============================================================================

professionalRouter.get(
  '/clients',
  requireAuth,
  requirePermission('professional:clients'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const clients = await ProfessionalClient.find({
        companyId: req.auth!.companyId,
        isDeleted: false,
      })
        .sort({ createdAt: -1 })
        .lean();
      res.json({ clients: clients.map((c) => ({ ...c, _id: String(c._id) })) });
    } catch (err) {
      next(err);
    }
  }
);

professionalRouter.post(
  '/clients',
  requireAuth,
  requirePermission('professional:clients'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          name: z.string().trim().min(2),
          companyName: z.string().trim().optional().default(''),
          clientType: z.enum(['BUSINESS', 'INDIVIDUAL', 'CORPORATE', 'NGO_TRUST']).default('BUSINESS'),
          email: z.string().trim().email().optional().or(z.literal('')),
          phone: z.string().trim().optional().default(''),
          pan: z.string().trim().optional().default(''),
          gstin: z.string().trim().optional().default(''),
          notes: z.string().max(600).optional().default(''),
        })
        .parse(req.body);

      const client = await ProfessionalClient.create({
        companyId: req.auth!.companyId,
        ownerUserId: req.auth!.userId,
        name: input.name,
        companyName: input.companyName,
        clientType: input.clientType,
        email: input.email || '',
        phone: input.phone,
        panMasked: input.pan ? maskPan(input.pan) : '',
        gstin: input.gstin.toUpperCase(),
        notes: input.notes,
      });

      await recordAuditLog({
        companyId: req.auth!.companyId,
        userId: req.auth!.userId,
        userEmail: req.auth!.email,
        action: 'CREATE_PROFESSIONAL_CLIENT',
        module: 'PROFESSIONAL',
        entityId: String(client._id),
        summary: `Added client ${client.name}`,
      });

      res.status(201).json({ client });
    } catch (err) {
      next(err);
    }
  }
);

professionalRouter.post(
  '/clients/:id/request-document',
  requireAuth,
  requirePermission('professional:clients'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { title } = z.object({ title: z.string().trim().min(2).max(160) }).parse(req.body);
      const client = await ProfessionalClient.findOne({
        _id: req.params.id,
        companyId: req.auth!.companyId,
        isDeleted: false,
      });
      if (!client) {
        res.status(404).json({ error: 'Client not found' });
        return;
      }
      client.documentsRequested.push({ title, status: 'REQUESTED', updatedAt: new Date() });
      await client.save();
      res.json({ client });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// COMPLIANCE CALENDAR & FILING TASKS (Preparation vs Confirmed Filing)
// ============================================================================

professionalRouter.get(
  '/compliance',
  requireAuth,
  requirePermission('professional:compliance'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tasks = await ComplianceTask.find({ companyId: req.auth!.companyId })
        .sort({ dueDate: 1 })
        .limit(100)
        .lean();
      res.json({ tasks: tasks.map((t) => ({ ...t, _id: String(t._id) })) });
    } catch (err) {
      next(err);
    }
  }
);

professionalRouter.post(
  '/compliance',
  requireAuth,
  requirePermission('professional:compliance'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          clientId: z.string().optional().nullable(),
          clientName: z.string().trim().min(2),
          category: z.enum(['GST', 'INCOME_TAX', 'TDS', 'ROC_MCA', 'LEGAL', 'AUDIT', 'OTHER']).default('GST'),
          title: z.string().trim().min(2).max(180),
          dueDate: z.string(),
          status: z.enum(['PENDING', 'IN_PROGRESS', 'PREPARED', 'FILED_CONFIRMED', 'OVERDUE']).optional().default('PENDING'),
          filingReference: z.string().trim().optional().default(''),
          notes: z.string().max(600).optional().default(''),
        })
        .parse(req.body);

      const task = await ComplianceTask.create({
        companyId: req.auth!.companyId,
        clientId: input.clientId || null,
        clientName: input.clientName,
        category: input.category,
        title: input.title,
        dueDate: new Date(input.dueDate),
        status: input.status,
        filingReference: input.filingReference,
        notes: input.notes,
        createdBy: req.auth!.userId,
      });

      res.status(201).json({ task });
    } catch (err) {
      next(err);
    }
  }
);

professionalRouter.patch(
  '/compliance/:id/status',
  requireAuth,
  requirePermission('professional:compliance'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          status: z.enum(['PENDING', 'IN_PROGRESS', 'PREPARED', 'FILED_CONFIRMED', 'OVERDUE']),
          filingReference: z.string().trim().optional().default(''),
        })
        .parse(req.body);

      const task = await ComplianceTask.findOne({
        _id: req.params.id,
        companyId: req.auth!.companyId,
      });
      if (!task) {
        res.status(404).json({ error: 'Compliance task not found' });
        return;
      }
      task.status = input.status;
      if (input.filingReference) task.filingReference = input.filingReference;
      await task.save();
      res.json({ task });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// LEGAL CASES & COURT HEARINGS (Advocate / Legal Executive)
// ============================================================================

professionalRouter.get(
  '/cases',
  requireAuth,
  requirePermission('professional:cases'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const cases = await LegalCase.find({ companyId: req.auth!.companyId })
        .sort({ nextHearingDate: 1, createdAt: -1 })
        .limit(100)
        .lean();
      res.json({ cases: cases.map((c) => ({ ...c, _id: String(c._id) })) });
    } catch (err) {
      next(err);
    }
  }
);

professionalRouter.post(
  '/cases',
  requireAuth,
  requirePermission('professional:cases'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          clientId: z.string().optional().nullable(),
          clientName: z.string().trim().min(2),
          caseNumber: z.string().trim().min(2),
          title: z.string().trim().min(2).max(200),
          courtOrForum: z.string().trim().optional().default(''),
          opposingParty: z.string().trim().optional().default(''),
          status: z.enum(['ACTIVE', 'HEARING_SCHEDULED', 'STAYED', 'DISPOSED']).optional().default('ACTIVE'),
          nextHearingDate: z.string().optional().nullable(),
          notes: z.string().max(800).optional().default(''),
        })
        .parse(req.body);

      const legalCase = await LegalCase.create({
        companyId: req.auth!.companyId,
        clientId: input.clientId || null,
        clientName: input.clientName,
        caseNumber: input.caseNumber,
        title: input.title,
        courtOrForum: input.courtOrForum,
        opposingParty: input.opposingParty,
        status: input.status,
        nextHearingDate: input.nextHearingDate ? new Date(input.nextHearingDate) : null,
        notes: input.notes,
        createdBy: req.auth!.userId,
      });

      res.status(201).json({ legalCase });
    } catch (err) {
      next(err);
    }
  }
);

professionalRouter.patch(
  '/cases/:id',
  requireAuth,
  requirePermission('professional:cases'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          status: z.enum(['ACTIVE', 'HEARING_SCHEDULED', 'STAYED', 'DISPOSED']).optional(),
          nextHearingDate: z.string().optional().nullable(),
          notes: z.string().max(800).optional(),
        })
        .parse(req.body);

      const legalCase = await LegalCase.findOne({
        _id: req.params.id,
        companyId: req.auth!.companyId,
      });
      if (!legalCase) {
        res.status(404).json({ error: 'Legal case not found' });
        return;
      }
      if (input.status) legalCase.status = input.status;
      if (input.nextHearingDate !== undefined) {
        legalCase.nextHearingDate = input.nextHearingDate ? new Date(input.nextHearingDate) : null;
      }
      if (input.notes !== undefined) legalCase.notes = input.notes;
      await legalCase.save();
      res.json({ legalCase });
    } catch (err) {
      next(err);
    }
  }
);
