% Medical Math - native matRad DICOM import workflow
% Educational/research use only. This workflow imports CT + RTSTRUCT and
% saves a metadata-stripped matRad data structure for inspection. It does NOT
% run treatment planning or optimization.

fprintf('MEDICALMATH_STAGE|initialization|Preparing native matRad DICOM importer.\n');
fflush(stdout);

matRad_rc;
matRad_cfg = MatRad_Config.instance();
matRad_cfg.disableGUI = true;

configPath = getenv('MEDICALMATH_DICOM_CONFIG');
if isempty(configPath) || exist(configPath, 'file') ~= 2
    error('Medical Math DICOM import configuration was not found.');
end

config = jsondecode(fileread(configPath));
inputDirectory = char(config.inputDirectory);
outputMatPath = char(config.outputMatPath);
outputJsonPath = char(config.outputJsonPath);

if exist(inputDirectory, 'dir') ~= 7
    error('The staged DICOM input directory does not exist.');
end

fprintf('MEDICALMATH_STAGE|dicom_packages|Loading Octave DICOM and image packages.\n');
fflush(stdout);
pkg load dicom;
pkg load image;

fprintf('MEDICALMATH_STAGE|dicom_scan|Scanning the uploaded CT and RTSTRUCT files.\n');
fflush(stdout);
dcmImpObj = matRad_DicomImporter(inputDirectory);

ctCount = size(dcmImpObj.importFiles.ct, 1);
rtssCount = size(dcmImpObj.importFiles.rtss, 1);

if ctCount < 2
    error('At least two CT slices are required for a 3D CT volume.');
end

if rtssCount ~= 1
    error('Exactly one RTSTRUCT file is required for this import.');
end

dcmImpObj.visBool = 0;
dcmImpObj.matRad_importDicom();

fprintf('MEDICALMATH_STAGE|native_import|Converting CT and RTSTRUCT into native matRad structures.\n');
fflush(stdout);

ct = dcmImpObj.ct;
cst = dcmImpObj.cst;

if isempty(ct) || ~isfield(ct, 'cubeHU') || isempty(ct.cubeHU) || isempty(ct.cubeHU{1})
    error('matRad did not produce a valid CT volume.');
end

if isempty(cst) || size(cst, 2) < 6
    error('matRad did not produce a valid structure set.');
end

% Remove DICOM header metadata before retaining the imported research data.
% The CT image volume and structure masks remain intact.
if isfield(ct, 'dicomMeta')
    ct = rmfield(ct, 'dicomMeta');
end
if isfield(ct, 'dicomInfo') && isfield(ct.dicomInfo, 'PatientName')
    ct.dicomInfo = rmfield(ct.dicomInfo, 'PatientName');
end
if isfield(ct, 'dicomInfo') && isfield(ct.dicomInfo, 'PatientID')
    ct.dicomInfo = rmfield(ct.dicomInfo, 'PatientID');
end

% Validate the native matRad CT grid before retaining any imported data.
ctVolume = ct.cubeHU{1};
ctDimensions = size(ctVolume);
if numel(ctDimensions) ~= 3 || any(~isfinite(double(ctDimensions))) || ...
        any(ctDimensions < 1) || prod(double(ctDimensions)) ~= numel(ctVolume)
    error('Imported CT volume must be a non-empty three-dimensional voxel grid.');
end

if ~isfield(ct, 'resolution') || ~all(isfield(ct.resolution, {'x', 'y', 'z'}))
    error('Imported CT is missing voxel-spacing metadata.');
end
spacingMm = [double(ct.resolution.x), double(ct.resolution.y), double(ct.resolution.z)];
if any(~isfinite(spacingMm)) || any(spacingMm <= 0)
    error('Imported CT voxel spacing must contain three positive finite millimetre values.');
end

if ~all(isfield(ct, {'x', 'y', 'z'})) || ...
        numel(ct.x) ~= ctDimensions(2) || ...
        numel(ct.y) ~= ctDimensions(1) || ...
        numel(ct.z) ~= ctDimensions(3)
    error('Imported CT patient-coordinate axes do not match the native voxel-grid dimensions.');
end
if any(~isfinite(double(ct.x(:)))) || any(~isfinite(double(ct.y(:)))) || ...
        any(~isfinite(double(ct.z(:))))
    error('Imported CT patient-coordinate axes contain non-finite values.');
end
originLpsMm = [double(ct.x(1)), double(ct.y(1)), double(ct.z(1))];

% Confirm that matRad returned one uniquely named structure row per ROI and
% that every voxel index is a valid linear index into the imported CT grid.
voxelGridCount = numel(ctVolume);
structureNames = cell(size(cst, 1), 1);
structures = struct('name', {}, 'type', {}, 'voxelCount', {}, 'volumeMl', {}, ...
    'empty', {}, 'alphaX', {}, 'betaX', {});
voxelVolumeMl = prod(spacingMm) / 1000;

for structureIndex = 1:size(cst, 1)
    structureName = strtrim(char(cst{structureIndex, 2}));
    if isempty(structureName)
        error('Imported structure %d has an empty ROI name.', structureIndex);
    end
    if any(strcmp(structureNames(1:structureIndex-1), structureName))
        error('Imported RTSTRUCT contains duplicate ROI name "%s".', structureName);
    end
    structureNames{structureIndex} = structureName;

    indices = cst{structureIndex, 4};
    if iscell(indices)
        if numel(indices) ~= 1
            error('Structure "%s" does not contain exactly one supported 3D mask.', structureName);
        end
        voxelIndices = indices{1};
    else
        voxelIndices = indices;
    end

    if isempty(voxelIndices)
        voxelCount = 0;
    else
        if ~isnumeric(voxelIndices) || ~isreal(voxelIndices) || ...
                any(~isfinite(double(voxelIndices(:)))) || ...
                any(double(voxelIndices(:)) ~= fix(double(voxelIndices(:)))) || ...
                any(double(voxelIndices(:)) < 1) || ...
                any(double(voxelIndices(:)) > voxelGridCount)
            error('Structure "%s" contains voxel indices outside the imported CT grid.', structureName);
        end
        if numel(unique(double(voxelIndices(:)))) ~= numel(voxelIndices)
            error('Structure "%s" contains duplicate voxel indices.', structureName);
        end
        voxelCount = numel(voxelIndices);
    end

    item = struct();
    item.name = structureName;
    item.type = char(cst{structureIndex, 3});
    item.voxelCount = double(voxelCount);
    item.volumeMl = double(voxelCount * voxelVolumeMl);
    item.empty = logical(voxelCount == 0);
    item.alphaX = [];
    item.betaX = [];
    structureMetadata = cst{structureIndex, 5};
    if isstruct(structureMetadata) && isfield(structureMetadata, 'alphaX') && ...
            isnumeric(structureMetadata.alphaX) && isscalar(structureMetadata.alphaX) && ...
            isfinite(structureMetadata.alphaX) && structureMetadata.alphaX > 0
        item.alphaX = double(structureMetadata.alphaX);
    end
    if isstruct(structureMetadata) && isfield(structureMetadata, 'betaX') && ...
            isnumeric(structureMetadata.betaX) && isscalar(structureMetadata.betaX) && ...
            isfinite(structureMetadata.betaX) && structureMetadata.betaX > 0
        item.betaX = double(structureMetadata.betaX);
    end
    structures(end + 1) = item;
end

fprintf('MEDICALMATH_STAGE|saving|Saving imported CT and structure data for this local research session.\n');
fflush(stdout);

save(outputMatPath, 'ct', 'cst', '-v7');

summary = struct();
summary.status = 'success';
summary.workflow = 'matRad native DICOM import';
summary.dataset = 'User-supplied CT + RTSTRUCT';
summary.ct = struct();
summary.ct.dimensionsYXZ = double(ctDimensions);
summary.ct.spacingMmXYZ = double(spacingMm);
summary.ct.originLpsMm = double(originLpsMm);
summary.ct.sliceCount = double(ctCount);
summary.ct.voxelCount = double(voxelGridCount);
summary.ct.geometryValidated = true;
summary.ct.coordinateSystem = 'matRad patient coordinates; source DICOM LPS mapping retained by matRad';
summary.structureCount = double(size(cst, 1));
summary.structureMasksValidated = true;
summary.nonEmptyStructureCount = double(sum(~[structures.empty]));
summary.structures = structures;
summary.savedDataFile = 'patient_data.mat';
summary.planningEnabled = false;
summary.notice = ['Structure roles are initially inferred by matRad from ROI names. ' ...
                  'Review and confirm target/OAR assignments before any planning. ' ...
                  'This import does not perform dose calculation or optimization.'];

jsonText = jsonencode(summary);
fileId = fopen(outputJsonPath, 'w');
if fileId < 0
    error('Could not create the DICOM import summary.');
end
fprintf(fileId, '%s', jsonText);
fclose(fileId);

fprintf('MEDICALMATH_STAGE|completed|Native CT and RTSTRUCT import completed successfully.\n');
fflush(stdout);
