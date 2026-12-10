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

ctDimensions = size(ct.cubeHU{1});
spacingMm = [ct.resolution.x, ct.resolution.y, ct.resolution.z];
originLpsMm = [ct.x(1), ct.y(1), ct.z(1)];

structures = struct('name', {}, 'type', {}, 'voxelCount', {}, 'volumeMl', {}, 'alphaX', {}, 'betaX', {});
voxelVolumeMl = prod(spacingMm) / 1000;

for structureIndex = 1:size(cst, 1)
    indices = cst{structureIndex, 4};
    voxelCount = 0;

    if iscell(indices) && ~isempty(indices)
        voxelCount = numel(indices{1});
    elseif ~isempty(indices)
        voxelCount = numel(indices);
    end

    item = struct();
    item.name = char(cst{structureIndex, 2});
    item.type = char(cst{structureIndex, 3});
    item.voxelCount = double(voxelCount);
    item.volumeMl = double(voxelCount * voxelVolumeMl);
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
summary.structureCount = double(size(cst, 1));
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
