const LABELS: Record<string, string> = {
  ok: "Attivo",
  active: "Attivo",
  inactive: "Non attivo",
  clienttransferprohibited: "Trasferimento bloccato",
  clientdeleteprohibited: "Cancellazione bloccata",
  clientupdateprohibited: "Modifiche bloccate",
  clientrenewprohibited: "Rinnovo bloccato",
  clienthold: "Sospeso dal registrar",
  servertransferprohibited: "Trasferimento bloccato dal registro",
  serverdeleteprohibited: "Cancellazione bloccata dal registro",
  serverupdateprohibited: "Modifiche bloccate dal registro",
  serverrenewprohibited: "Rinnovo bloccato dal registro",
  serverhold: "Sospeso dal registro",
  pendingdelete: "In cancellazione",
  pendingtransfer: "Trasferimento in corso",
  pendingrenew: "Rinnovo in corso",
  pendingcreate: "Registrazione in corso",
  pendingupdate: "Modifica in corso",
  pendingrestore: "Ripristino in corso",
  redemptionperiod: "Periodo di riscatto (dominio scaduto, recuperabile)",
  addperiod: "Appena registrato",
  autorenewperiod: "Rinnovo automatico",
  renewperiod: "Appena rinnovato",
  transferperiod: "Appena trasferito",
};

/** A WHOIS/RDAP status ("clientTransferProhibited", "client transfer prohibited") in plain Italian; unknown ones as they are. */
export function eppStatusLabel(raw: string): string {
  const key = raw.toLowerCase().replace(/[^a-z]/g, "");
  return LABELS[key] ?? raw;
}
