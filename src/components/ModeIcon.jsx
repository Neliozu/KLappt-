import { Bike, Bus, Car, Clock, Footprints, Train, Users, Zap } from 'lucide-react';

export default function ModeIcon({ mode, className = 'h-3.5 w-3.5' }) {
  switch (mode) {
    case 'bus':
    case 'tram':
      return <Bus className={className} />;
    case 'train':
      return <Train className={className} />;
    case 'bike':
      return <Bike className={className} />;
    case 'scooter':
      return <Zap className={className} />;
    case 'car':
    case 'taxi':
    case 'uber':
      return <Car className={className} />;
    case 'shared':
      return <Users className={className} />;
    case 'wait':
      return <Clock className={className} />;
    default:
      return <Footprints className={className} />;
  }
}
