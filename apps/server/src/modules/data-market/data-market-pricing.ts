import { DataLicenseType, DataProductGrade, Prisma } from '@prisma/client'

export const DATA_MARKET_PRICING_POLICY_VERSION = 2

const gradeBase: Record<DataProductGrade, bigint> = {
  COMMUNITY: 50n,
  VERIFIED: 90n,
  COMPETITION_GRADE: 150n,
}

export function difficultyPricingMultiplier(level: string | null | undefined) {
  if (!/^D(?:[0-9]|1[0-4])$/.test(level || '')) return { numerator: 1n, denominator: 1n, label: null as string | null }
  const numeric = Number(level!.slice(1))
  if (numeric >= 12) return { numerator: 2n, denominator: 1n, label: level! }
  if (numeric >= 9) return { numerator: 3n, denominator: 2n, label: level! }
  if (numeric >= 5) return { numerator: 5n, denominator: 4n, label: level! }
  return { numerator: 1n, denominator: 1n, label: level! }
}

function licenseFactor(license: DataLicenseType) {
  return license === 'PERSONAL' ? 1n : license === 'ORGANIZATION' ? 2n : 3n
}

export function automaticPriceCarits(grade: DataProductGrade, license: DataLicenseType, difficultyLevel?: string | null) {
  const multiplier = difficultyPricingMultiplier(difficultyLevel)
  const raw = gradeBase[grade] * licenseFactor(license) * multiplier.numerator / multiplier.denominator
  return ((raw + 4n) / 5n) * 5n
}

export async function refreshDataProductPricingForProblem(
  tx: Prisma.TransactionClient,
  problemId: number,
  difficultyLevel: string | null | undefined,
  difficultyRevision: number,
) {
  const products = await tx.dataProduct.findMany({
    where: { problemId, status: 'ACTIVE', updatePolicy: 'CURRENT_SLOT' },
    include: { Prices: { where: { supersededAt: null } } },
  })
  const changedAt = new Date()
  for (const product of products) {
    if (!product.Prices.length) continue
    const maxVersion = await tx.dataProductPrice.aggregate({ where: { dataProductId: product.id }, _max: { pricingVersion: true } })
    const pricingVersion = (maxVersion._max.pricingVersion || 0) + 1
    await tx.dataProductPrice.updateMany({ where: { dataProductId: product.id, supersededAt: null }, data: { supersededAt: changedAt } })
    await tx.dataProductPrice.createMany({ data: product.Prices.map(price => ({
      dataProductId: product.id,
      licenseType: price.licenseType,
      amountCarits: automaticPriceCarits(product.grade, price.licenseType, difficultyLevel),
      pricingVersion,
      difficultyLevel: difficultyLevel || null,
      difficultyRevision,
      pricingEvidence: {
        grade: product.grade,
        licenseType: price.licenseType,
        difficultyLevel: difficultyLevel || null,
        difficultyRevision,
        policyVersion: DATA_MARKET_PRICING_POLICY_VERSION,
        formula: 'grade_base_x_license_factor_x_difficulty_multiplier_round_5',
      },
      validFrom: changedAt,
    })) })
  }
  return products.length
}