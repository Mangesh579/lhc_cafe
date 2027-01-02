import { Router, type IRouter } from "express";
import healthRouter from "./health";
import activityRouter from "./activity";
import helpTicketsRouter from "./helpTickets";
import accountantQuestionsRouter from "./accountantQuestions";
import reprintRequestsRouter from "./reprintRequests";
import accessListRouter from "./accessList";
import authRouter from "./auth";
import menuRouter from "./menu";
import inventoryRouter from "./inventory";
import stockCountsRouter from "./stockCounts";
import ordersRouter from "./orders";
import tablesRouter from "./tables";
import eventsRouter from "./events";
import loyaltyRouter from "./loyalty";
import dashboardRouter from "./dashboard";
import publicRouter from "./public";
import equipmentRouter from "./equipment";
import wasteRouter from "./waste";
import staffRouter from "./staff";
import systemRouter from "./system";
import alertsRouter from "./alerts";
import tableRequestsRouter from "./tableRequests";
import receivablesRouter from "./receivables";
import settlementsRouter from "./settlements";
import accountConversionRouter from "./accountConversion";
import staysRouter from "./stays";
import hotelRouter from "./hotel";
import { actorContext } from "../lib/actor";
import hotelFolioRouter from "./hotelFolio";
import hotelSettleRouter from "./hotelSettle";
import sulimhaBooksRouter from "./sulimhaBooks";
import hotelIcalRouter from "./hotelIcal";
import hotelServiceRouter from "./hotelService";
import hotelImportRouter from "./hotelImport";
import glRouter from "./gl";
import reportsRouter from "./reports";
import taxesRouter from "./taxes";
import schoolRouter from "./school";
import payrollRouter from "./payroll";
import ownerRouter from "./owner";
import backupsRouter from "./backups";
import dataExportRouter from "./dataExport";
import speedRouter from "./speed";
import purchasesRouter from "./purchases";
import purchaseRequestsRouter from "./purchaseRequests";
import cashVouchersRouter from "./cashVouchers";
import accountingChoicesRouter from "./accountingChoices";
import sulimhaPaperRouter from "./sulimhaPaper";
import sulimhaPurchasesRouter from "./sulimhaPurchases";

const router: IRouter = Router();

router.use(healthRouter);
router.use(activityRouter);
router.use(accessListRouter); // Build 15: Users > Roles > Print access list
router.use(authRouter);
router.use(menuRouter);
router.use(stockCountsRouter);
router.use(inventoryRouter);
router.use(ordersRouter);
router.use(tablesRouter);
router.use(loyaltyRouter);
router.use(eventsRouter);
router.use(dashboardRouter);
router.use("/public", publicRouter);
router.use(equipmentRouter);
router.use(wasteRouter);
router.use(staffRouter);
router.use(systemRouter);
router.use(alertsRouter);
router.use(tableRequestsRouter);
router.use(receivablesRouter);
router.use(settlementsRouter);
router.use(accountConversionRouter);
router.use(purchaseRequestsRouter); // before purchasesRouter: /purchase-bills/requests is not a bill id
router.use(cashVouchersRouter); // Build 13: purchases without a bill
router.use(accountingChoicesRouter); // the accountant's answers (migration 074)
router.use(sulimhaPaperRouter); // Build 17: Sulimha's paper invoices before the go-live date
router.use(sulimhaPurchasesRouter); // Build 17: Sulimha's purchases, Purchase Register and VAT return
router.use(purchasesRouter);
router.use(staysRouter);
router.use("/hotel", actorContext); // Build 4: the user named in row_history (lib/actor.ts)
router.use(hotelRouter);
router.use(hotelFolioRouter);
router.use(hotelSettleRouter);
router.use(sulimhaBooksRouter);
router.use(hotelIcalRouter);
router.use(hotelServiceRouter);
router.use(hotelImportRouter);
router.use(glRouter);
router.use(reportsRouter);
router.use(taxesRouter);
router.use(schoolRouter);
router.use(payrollRouter);
router.use(ownerRouter);
router.use(backupsRouter);
router.use(dataExportRouter);
router.use(speedRouter);
router.use(helpTicketsRouter);
router.use(accountantQuestionsRouter);
router.use(reprintRequestsRouter); // ask for a reprint, approve it (migration 085)

export default router;
