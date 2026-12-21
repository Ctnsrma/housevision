export { ROLES, authorize, createHttpMembershipClient, type Role, type Membership, type MembershipClient } from '@housevision/shared';
import type { Role } from '@housevision/shared';

export const CAN_EDIT_REQUIREMENTS = ['owner', 'architect'] as const satisfies readonly Role[];
export const CAN_EDIT_SITE = ['owner', 'architect', 'technician'] as const satisfies readonly Role[];
