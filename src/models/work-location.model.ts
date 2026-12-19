import mongoose, { Document, Schema } from 'mongoose';

export type WorkSiteType =
  | 'head_office'
  | 'branch'
  | 'client_site'
  | 'warehouse'
  | 'factory'
  | 'field';

export interface IWorkLocation extends Document {
  name: string;
  code: string;
  siteType: WorkSiteType;
  address: string;
  city?: string;
  state?: string;
  pincode?: string;
  latitude: number;
  longitude: number;
  radius: number; // meters
  officeStartTime: string;
  officeEndTime: string;
  slotHint: 'any' | 'morning' | 'afternoon' | 'evening';
  geofenceStrict: boolean;
  requireSelfie: boolean;
  allowCrossSiteCheckout: boolean;
  managerName?: string;
  contactPhone?: string;
  notes?: string;
  isActive: boolean;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

const workLocationSchema = new Schema<IWorkLocation>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    siteType: {
      type: String,
      enum: ['head_office', 'branch', 'client_site', 'warehouse', 'factory', 'field'],
      default: 'branch',
    },
    address: {
      type: String,
      required: true,
      trim: true,
    },
    city: {
      type: String,
      trim: true,
    },
    state: {
      type: String,
      trim: true,
    },
    pincode: {
      type: String,
      trim: true,
    },
    latitude: {
      type: Number,
      required: true,
    },
    longitude: {
      type: Number,
      required: true,
    },
    radius: {
      type: Number,
      default: 250,
    },
    officeStartTime: {
      type: String,
      default: '09:00',
    },
    officeEndTime: {
      type: String,
      default: '20:00',
    },
    slotHint: {
      type: String,
      enum: ['any', 'morning', 'afternoon', 'evening'],
      default: 'any',
    },
    geofenceStrict: {
      type: Boolean,
      default: false,
    },
    requireSelfie: {
      type: Boolean,
      default: true,
    },
    allowCrossSiteCheckout: {
      type: Boolean,
      default: true,
    },
    managerName: {
      type: String,
      trim: true,
    },
    contactPhone: {
      type: String,
      trim: true,
    },
    notes: {
      type: String,
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

workLocationSchema.index({ isActive: 1, name: 1 });
workLocationSchema.index({ code: 1 });

export const WorkLocation = mongoose.model<IWorkLocation>('WorkLocation', workLocationSchema);

export const DEFAULT_WORK_LOCATIONS = [
  {
    name: 'Head Office — Coral Tower',
    code: 'SITE-1',
    siteType: 'head_office' as WorkSiteType,
    address: 'Corporate Head Office, Main Business Park',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    pincode: '221001',
    latitude: 25.3176,
    longitude: 82.9739,
    radius: 300,
    officeStartTime: '09:00',
    officeEndTime: '20:00',
    slotHint: 'morning' as const,
    geofenceStrict: false,
    requireSelfie: true,
    allowCrossSiteCheckout: true,
  },
  {
    name: 'Site B — North Branch',
    code: 'SITE-2',
    siteType: 'branch' as WorkSiteType,
    address: 'North Operations Hub, Industrial Area',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    pincode: '221002',
    latitude: 25.3312,
    longitude: 82.9901,
    radius: 300,
    officeStartTime: '09:00',
    officeEndTime: '20:00',
    slotHint: 'afternoon' as const,
    geofenceStrict: false,
    requireSelfie: true,
    allowCrossSiteCheckout: true,
  },
  {
    name: 'Site C — Client Project Site',
    code: 'SITE-3',
    siteType: 'client_site' as WorkSiteType,
    address: 'Commercial Complex, Phase 2',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    pincode: '221005',
    latitude: 25.2995,
    longitude: 82.9614,
    radius: 300,
    officeStartTime: '09:00',
    officeEndTime: '20:00',
    slotHint: 'afternoon' as const,
    geofenceStrict: false,
    requireSelfie: true,
    allowCrossSiteCheckout: true,
  },
  {
    name: 'Site D — Warehouse & Dispatch',
    code: 'SITE-4',
    siteType: 'warehouse' as WorkSiteType,
    address: 'Logistics Park, Ring Road',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    pincode: '221007',
    latitude: 25.344,
    longitude: 82.952,
    radius: 300,
    officeStartTime: '09:00',
    officeEndTime: '20:00',
    slotHint: 'evening' as const,
    geofenceStrict: false,
    requireSelfie: true,
    allowCrossSiteCheckout: true,
  },
  {
    name: 'Site E — Field / Remote Location',
    code: 'SITE-5',
    siteType: 'field' as WorkSiteType,
    address: 'On-Field Client Visit / Mobile GPS Site',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    pincode: '221010',
    latitude: 25.3105,
    longitude: 83.005,
    radius: 500,
    officeStartTime: '09:00',
    officeEndTime: '20:00',
    slotHint: 'any' as const,
    geofenceStrict: false,
    requireSelfie: true,
    allowCrossSiteCheckout: true,
  },
];

export const ensureDefaultWorkLocations = async (
  includeInactive: boolean = false
): Promise<IWorkLocation[]> => {
  const totalCount = await WorkLocation.countDocuments();
  if (totalCount === 0) {
    await WorkLocation.insertMany(DEFAULT_WORK_LOCATIONS);
  }
  const filter = includeInactive ? {} : { isActive: true };
  return WorkLocation.find(filter).sort({ createdAt: 1 });
};
