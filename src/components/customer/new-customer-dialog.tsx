"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { useT } from "@/i18n/client";
import customersCards from "@/i18n/messages/customers-cards";
import { CustomerForm } from "./customer-edit-dialog";

/** "Nuovo cliente" on /clienti: the edit form in creation mode. */
export function NewCustomerDialog() {
  const t = useT(customersCards);
  const [open, setOpen] = useState(false);
  const [gen, setGen] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setGen((g) => g + 1); // an empty form at every opening
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        <Button className="h-11 md:h-9">
          <Plus aria-hidden />
          {t("newCustomer")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <CustomerForm key={gen} customer={null} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
