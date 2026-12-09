import { defineMessages } from "../define.ts";

/** The sign-in page (before login). It never says whether an email address has an account. */
export default defineMessages(
  "shell-auth",
  {
    subtitle: "Accedi per continuare",
    email: "Email",
    password: "Password",
    submit: "Accedi",
    tooManyAttempts: "Troppi tentativi, riprova tra poco",
    banned: "Account disattivato: chiedi a un amministratore di riattivarlo",
    invalid: "Email o password non corretti",
  },
  {
    subtitle: "Prijavi se za nastavak",
    email: "E-mail",
    password: "Lozinka",
    submit: "Prijavi se",
    tooManyAttempts: "Previše pokušaja, pokušaj ponovno za nekoliko trenutaka",
    banned: "Račun je deaktiviran: zatraži od administratora da ga ponovno aktivira",
    invalid: "E-mail ili lozinka nisu ispravni",
  },
);
