// Creates the first admin (operator) user for the Gemprint admin panel.
//
// Registered as a Payload bin script (`payload create-first-user`) via the
// `bin` array in `payload.config.ts`. Reads the email/password from the
// `PAYLOAD_ADMIN_EMAIL` and `PAYLOAD_ADMIN_PASSWORD` environment variables, or
// prompts for them interactively when they are not set.
//
// It refuses to run when at least one user already exists, so it can only ever
// be used to bootstrap a fresh database.
import { getPayload } from "payload";
import prompts from "prompts";

/** @param {import("payload").SanitizedConfig} config */
export async function script(config) {
  const payload = await getPayload({ config });

  try {
    const { totalDocs } = await payload.find({
      collection: "users",
      limit: 1,
      depth: 0,
      overrideAccess: true,
    });

    if (totalDocs > 0) {
      console.error(
        "An operator already exists. Refusing to create another first user.",
      );
      process.exit(1);
    }

    let email = process.env.PAYLOAD_ADMIN_EMAIL;
    let password = process.env.PAYLOAD_ADMIN_PASSWORD;
    let name = process.env.PAYLOAD_ADMIN_NAME || "Admin";

    if (!email || !password) {
      const answers = await prompts(
        [
          {
            type: "text",
            name: "name",
            message: "Name",
            initial: name,
          },
          {
            type: "text",
            name: "email",
            message: "Email",
            initial: email,
          },
          {
            type: "password",
            name: "password",
            message: "Password",
          },
        ],
        { onCancel: () => process.exit(1) },
      );

      name = answers.name || name;
      email = answers.email;
      password = answers.password;
    }

    if (!email || !password) {
      console.error("An email and password are required.");
      process.exit(1);
    }

    await payload.create({
      collection: "users",
      overrideAccess: true,
      data: {
        email,
        password,
        name,
        role: "admin",
      },
    });

    console.log(`Created first user: ${email} (role: admin)`);
  } finally {
    await payload.destroy();
  }
}
