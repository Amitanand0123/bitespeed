import prisma from "../prisma";

interface IdentifyRequest {
  email?: string | null;
  phoneNumber?: string | null;
}

interface IdentifyResponse {
  contact: {
    primaryContatctId: number;
    emails: string[];
    phoneNumbers: string[];
    secondaryContactIds: number[];
  };
}

export async function identify(request: IdentifyRequest): Promise<IdentifyResponse> {
  const { email, phoneNumber } = request;

  // Find all contacts that match the given email or phoneNumber
  const whereConditions: any[] = [];
  if (email) whereConditions.push({ email });
  if (phoneNumber) whereConditions.push({ phoneNumber });

  if (whereConditions.length === 0) {
    throw new Error("At least one of email or phoneNumber must be provided");
  }

  const matchingContacts = await prisma.contact.findMany({
    where: {
      OR: whereConditions,
      deletedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  // Case 1: No existing contacts — create a new primary contact
  if (matchingContacts.length === 0) {
    const newContact = await prisma.contact.create({
      data: {
        email: email || null,
        phoneNumber: phoneNumber || null,
        linkPrecedence: "primary",
      },
    });

    return formatResponse(newContact.id);
  }

  // Gather all primary IDs involved (resolve linkedId for secondary contacts)
  const primaryIds = new Set<number>();
  for (const contact of matchingContacts) {
    if (contact.linkPrecedence === "primary") {
      primaryIds.add(contact.id);
    } else if (contact.linkedId) {
      primaryIds.add(contact.linkedId);
    }
  }

  const primaryIdArray = Array.from(primaryIds);

  // Case 2: Multiple primary contacts found — merge them
  if (primaryIdArray.length > 1) {
    // Fetch all primary contacts to determine the oldest
    const primaryContacts = await prisma.contact.findMany({
      where: { id: { in: primaryIdArray }, deletedAt: null },
      orderBy: { createdAt: "asc" },
    });

    const oldestPrimary = primaryContacts[0];
    const primaryIdsToConvert = primaryContacts.slice(1).map((c) => c.id);

    // Turn the newer primary contacts into secondary contacts
    await prisma.contact.updateMany({
      where: { id: { in: primaryIdsToConvert } },
      data: {
        linkPrecedence: "secondary",
        linkedId: oldestPrimary.id,
        updatedAt: new Date(),
      },
    });

    // Re-link all secondaries of the converted primaries to the oldest primary
    await prisma.contact.updateMany({
      where: {
        linkedId: { in: primaryIdsToConvert },
        deletedAt: null,
      },
      data: {
        linkedId: oldestPrimary.id,
        updatedAt: new Date(),
      },
    });

    // Check if we need to create a new secondary for new info
    await createSecondaryIfNeeded(oldestPrimary.id, email, phoneNumber);

    return formatResponse(oldestPrimary.id);
  }

  // Case 3: Single primary contact — check if new info needs a secondary
  const primaryId = primaryIdArray[0];
  await createSecondaryIfNeeded(primaryId, email, phoneNumber);

  return formatResponse(primaryId);
}

async function createSecondaryIfNeeded(
  primaryId: number,
  email: string | null | undefined,
  phoneNumber: string | null | undefined
): Promise<void> {
  // Get all contacts in this group
  const allContacts = await prisma.contact.findMany({
    where: {
      OR: [{ id: primaryId }, { linkedId: primaryId }],
      deletedAt: null,
    },
  });

  const existingEmails = new Set(allContacts.map((c) => c.email).filter(Boolean));
  const existingPhones = new Set(allContacts.map((c) => c.phoneNumber).filter(Boolean));

  const hasNewEmail = email && !existingEmails.has(email);
  const hasNewPhone = phoneNumber && !existingPhones.has(phoneNumber);

  // Only create a secondary if there is genuinely new information
  if (hasNewEmail || hasNewPhone) {
    await prisma.contact.create({
      data: {
        email: email || null,
        phoneNumber: phoneNumber || null,
        linkedId: primaryId,
        linkPrecedence: "secondary",
      },
    });
  }
}

async function formatResponse(primaryId: number): Promise<IdentifyResponse> {
  const primaryContact = await prisma.contact.findUnique({
    where: { id: primaryId },
  });

  if (!primaryContact) {
    throw new Error("Primary contact not found");
  }

  const secondaryContacts = await prisma.contact.findMany({
    where: {
      linkedId: primaryId,
      deletedAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  const allContacts = [primaryContact, ...secondaryContacts];

  // Collect unique emails and phone numbers, primary's first
  const emails: string[] = [];
  const phoneNumbers: string[] = [];

  for (const contact of allContacts) {
    if (contact.email && !emails.includes(contact.email)) {
      emails.push(contact.email);
    }
    if (contact.phoneNumber && !phoneNumbers.includes(contact.phoneNumber)) {
      phoneNumbers.push(contact.phoneNumber);
    }
  }

  return {
    contact: {
      primaryContatctId: primaryId,
      emails,
      phoneNumbers,
      secondaryContactIds: secondaryContacts.map((c) => c.id),
    },
  };
}
